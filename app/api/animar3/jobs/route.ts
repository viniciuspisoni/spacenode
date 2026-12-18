import { NextRequest, NextResponse } from 'next/server'
import { getRequestUser } from '@/lib/auth/request-user'
import { createAdminClient } from '@/lib/supabase/admin'
import { DIRECT_UPLOAD_AREAS, downloadDirectUpload } from '@/lib/storage/direct-upload'
import { buildDirection, isTakeId } from '@/lib/video/direction/takes'
import { sanitizeReading } from '@/lib/video/direction/reading'
import { isDurationId, isFormatId } from '@/lib/video/direction/engines'
import { prepareFirstFrame } from '@/lib/video/direction/prepareImage'
import { submitVideoTask, uploadToProvider } from '@/lib/video/jobs/provider'
import { readVideoJob, videoJobView } from '@/lib/video/jobs/service'
import { animar35FlagOn, canUseAnimar3 } from '@/lib/animar3/access'
import {
  ANIMAR3_ENGINES, animar3Nodes, animar3Unsupported, isAnimar35Engine, isAnimar3EngineId,
} from '@/lib/animar3/engines'
import { animar3ProductId } from '@/lib/animar3/names'
import { buildTransitionDirection, TRANSITION_MOTION_ID } from '@/lib/animar3/brief'
import { frameSize, prepareEndFrame } from '@/lib/animar3/frames'

export const maxDuration = 60

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NOTE_MAX = 200

// Animar 3.0 · geração. Corpo:
//   { requestId, sourceKey, endKey?, engine, take, format, duration, note?, reading? }
// Mesma fila do Animar (video_jobs + cron): o acompanhamento segue por
// GET /api/video/jobs/[jobId]. O que muda é o motor, à escolha do usuário
// (lib/animar3/engines), e o quadro final opcional (endKey), que transforma o
// take numa transição com a câmera parada. Tudo é validado antes do débito; o
// débito e o job nascem juntos na RPC reserve_video_job, idempotente por
// requestId. Falha depois do débito → fail_video_job estorna.
export async function POST(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const admin = createAdminClient()
  if (!(await canUseAnimar3(admin, { id: user.id, email: user.email }))) {
    return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })
  }

  const body = await req.json().catch(() => null)
  const requestId = typeof body?.requestId === 'string' ? body.requestId : ''
  const sourceKey = typeof body?.sourceKey === 'string' ? body.sourceKey : ''
  const endKey = typeof body?.endKey === 'string' && body.endKey ? body.endKey : null
  const engine = body?.engine
  const take = body?.take
  const format = body?.format
  const duration = body?.duration
  const note = typeof body?.note === 'string' ? body.note.replace(/\s+/g, ' ').trim() : ''
  if (
    !UUID_RE.test(requestId) || !sourceKey || !isAnimar3EngineId(engine) || !isTakeId(take) ||
    !isFormatId(format) || !isDurationId(duration) || note.length > NOTE_MAX
  ) {
    return NextResponse.json({ error: 'Parâmetros de vídeo inválidos' }, { status: 400 })
  }
  // Motor do 3.5 com a chave desligada: como se não existisse.
  if (isAnimar35Engine(engine) && !animar35FlagOn()) {
    return NextResponse.json({ error: 'Parâmetros de vídeo inválidos' }, { status: 400 })
  }
  if (!process.env.FAL_KEY) return NextResponse.json({ error: 'Geração indisponível' }, { status: 503 })

  const withEnd = endKey !== null
  const unsupported = animar3Unsupported(engine, { take, withEnd })
  if (unsupported) return NextResponse.json({ error: unsupported }, { status: 400 })

  const reading = body?.reading ? sanitizeReading(body.reading, body.reading?.source === 'ai' ? 'ai' : 'fallback') : null
  if (!withEnd && take === 'revelar' && reading && reading.space !== 'exterior' && reading.space !== 'aerial') {
    return NextResponse.json({ error: 'Revelar é para vistas externas.' }, { status: 400 })
  }

  const spec = ANIMAR3_ENGINES[engine]
  const motionId = withEnd ? TRANSITION_MOTION_ID : take
  const prompt = withEnd ? buildTransitionDirection({ reading, note }) : buildDirection({ take, reading, note })
  const nodes = animar3Nodes(engine, duration)
  const area = DIRECT_UPLOAD_AREAS['animar-source']

  const src = await downloadDirectUpload(admin, area, user.id, {}, sourceKey)
  if (!src.ok) return NextResponse.json({ error: src.message }, { status: src.status })
  const end = endKey ? await downloadDirectUpload(admin, area, user.id, {}, endKey) : null
  if (end && !end.ok) return NextResponse.json({ error: end.message }, { status: end.status })

  // Recorte antes do débito: imagem corrompida não custa nada ao usuário.
  let frame: Buffer
  let endFrame: Buffer | null = null
  try {
    frame = await prepareFirstFrame(src.buffer, format)
    if (end?.ok) endFrame = await prepareEndFrame(end.buffer, format, await frameSize(frame))
  } catch (error) {
    console.error('[animar3/jobs] imagem ilegível:', error)
    return NextResponse.json({ error: 'Não conseguimos ler esta imagem. Envie um JPG ou PNG.' }, { status: 400 })
  }

  let jobId: string | null = null
  let created = false
  try {
    const { data: reservation, error: reserveError } = await admin.rpc('reserve_video_job', {
      p_user_id: user.id, p_request_id: requestId,
      // model_id vira renders.style e volta ao navegador (job e galeria): vai o
      // id de produto, e o endpoint fica só em provider_endpoint, no servidor.
      p_model_id: animar3ProductId(engine), p_endpoint: spec.endpoint,
      p_duration: duration, p_aspect_ratio: format,
      p_motion_id: motionId, p_video_type: animar3ProductId(engine),
      p_input_url: src.url, p_prompt: prompt, p_negative_prompt: null,
      p_user_prompt: note || null, p_nodes_cost: nodes,
    })
    if (reserveError) {
      if (reserveError.code === 'P0001') {
        return NextResponse.json({ error: `Nodes insuficientes. Este vídeo usa ${nodes}.` }, { status: 402 })
      }
      throw reserveError
    }
    jobId = reservation?.job_id ?? null
    created = reservation?.created === true
    if (!jobId) throw new Error('Reserva sem job_id')
    if (!created) {
      const job = await readVideoJob(admin, jobId)
      return NextResponse.json({ jobId, job: await videoJobView(admin, job) })
    }

    const imageUrl = await uploadToProvider(frame, `animar3-${jobId}.jpg`, 'image/jpeg')
    const endImageUrl = endFrame ? await uploadToProvider(endFrame, `animar3-${jobId}-fim.jpg`, 'image/jpeg') : undefined
    // Sem motor reserva: o outro motor tem outro preço e outro resultado. Se o
    // envio falhar, estorna e o usuário escolhe de novo.
    const { requestId: providerRequestId } = await submitVideoTask(
      spec.endpoint, spec.buildInput({ imageUrl, endImageUrl, prompt, duration, take: withEnd ? 'transicao' : take }),
    )

    const { error: updateError } = await admin.from('video_jobs')
      .update({ provider_request_id: providerRequestId, status: 'processing' })
      .eq('id', jobId).eq('status', 'submitting').select('id').single()
    if (updateError) throw updateError
    const job = await readVideoJob(admin, jobId)
    return NextResponse.json({ jobId, job: await videoJobView(admin, job), nodesCharged: nodes })
  } catch (error) {
    console.error('[animar3/jobs] envio falhou:', { jobId, error })
    if (created && jobId) {
      const { error: refundError } = await admin.rpc('fail_video_job', {
        p_job_id: jobId, p_message: 'Falha ao iniciar a geração',
      })
      if (refundError) console.error('[animar3/jobs] estorno falhou:', { jobId, refundError })
    }
    return NextResponse.json({ error: 'Falha ao iniciar a geração. Os nodes foram devolvidos.' }, { status: 500 })
  }
}
