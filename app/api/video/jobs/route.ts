import { NextRequest, NextResponse } from 'next/server'
import { getRequestUser } from '@/lib/auth/request-user'
import { createAdminClient } from '@/lib/supabase/admin'
import { DIRECT_UPLOAD_AREAS, downloadDirectUpload } from '@/lib/storage/direct-upload'
import { buildDirection, DIRECTION_VERSION, isTakeId } from '@/lib/video/direction/takes'
import { sanitizeReading } from '@/lib/video/direction/reading'
import {
  FALLBACK_ENGINE, PRIMARY_ENGINE, isDurationId, isFormatId, nodesFor, type Engine,
} from '@/lib/video/direction/engines'
import { prepareFirstFrame } from '@/lib/video/direction/prepareImage'
import { submitVideoTask, uploadToProvider } from '@/lib/video/jobs/provider'
import { readVideoJob, videoJobView } from '@/lib/video/jobs/service'

export const maxDuration = 60

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NOTE_MAX = 200

// Animar 3.0 · geração. Corpo:
//   { requestId, sourceKey, take, format, duration, note?, reading? }
// A leitura vem do browser (POST /api/video/read) e é re-sanitizada aqui: ela
// só alimenta o texto do brief, nunca preço nem motor. Tudo é validado antes
// do débito; o débito e o job nascem juntos na RPC reserve_video_job, que é
// idempotente por requestId. Falha após o débito → fail_video_job estorna.
export async function POST(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const body = await req.json().catch(() => null)
  const requestId = typeof body?.requestId === 'string' ? body.requestId : ''
  const sourceKey = typeof body?.sourceKey === 'string' ? body.sourceKey : ''
  const take = body?.take
  const format = body?.format
  const duration = body?.duration
  const note = typeof body?.note === 'string' ? body.note.replace(/\s+/g, ' ').trim() : ''
  if (
    !UUID_RE.test(requestId) || !sourceKey || !isTakeId(take) ||
    !isFormatId(format) || !isDurationId(duration) || note.length > NOTE_MAX
  ) {
    return NextResponse.json({ error: 'Parâmetros de vídeo inválidos' }, { status: 400 })
  }
  if (!process.env.FAL_KEY) return NextResponse.json({ error: 'Geração indisponível' }, { status: 503 })

  const reading = body?.reading ? sanitizeReading(body.reading, body.reading?.source === 'ai' ? 'ai' : 'fallback') : null
  if (take === 'revelar' && reading && reading.space !== 'exterior' && reading.space !== 'aerial') {
    return NextResponse.json({ error: 'Revelar é para vistas externas.' }, { status: 400 })
  }
  const prompt = buildDirection({ take, reading, note })
  const nodes = nodesFor(duration)
  const admin = createAdminClient()

  const src = await downloadDirectUpload(admin, DIRECT_UPLOAD_AREAS['animar-source'], user.id, {}, sourceKey)
  if (!src.ok) return NextResponse.json({ error: src.message }, { status: src.status })

  // Recorte antes do débito: imagem corrompida não custa nada ao usuário.
  let frame: Buffer
  try {
    frame = await prepareFirstFrame(src.buffer, format)
  } catch (error) {
    console.error('[video/jobs] imagem ilegível:', error)
    return NextResponse.json({ error: 'Não conseguimos ler esta imagem. Envie um JPG ou PNG.' }, { status: 400 })
  }

  let jobId: string | null = null
  let created = false
  try {
    const { data: reservation, error: reserveError } = await admin.rpc('reserve_video_job', {
      p_user_id: user.id, p_request_id: requestId,
      p_model_id: PRIMARY_ENGINE.id, p_endpoint: PRIMARY_ENGINE.id,
      p_duration: duration, p_aspect_ratio: format,
      p_motion_id: take, p_video_type: `animar-${DIRECTION_VERSION}`,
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

    const imageUrl = await uploadToProvider(frame, `animar-${jobId}.jpg`, 'image/jpeg')
    const submit = async (engine: Engine) => submitVideoTask(
      engine.id, engine.buildInput({ imageUrl, prompt, duration }),
    )
    let engine = PRIMARY_ENGINE
    let providerRequestId: string
    try {
      ;({ requestId: providerRequestId } = await submit(engine))
    } catch (primaryError) {
      console.error('[video/jobs] motor principal recusou o envio, usando a reserva:', primaryError)
      engine = FALLBACK_ENGINE
      ;({ requestId: providerRequestId } = await submit(engine))
    }

    const { error: updateError } = await admin.from('video_jobs')
      .update({
        provider_request_id: providerRequestId,
        provider_endpoint: engine.id,
        model_id: engine.id,
        status: 'processing',
      })
      .eq('id', jobId).eq('status', 'submitting').select('id').single()
    if (updateError) throw updateError
    const job = await readVideoJob(admin, jobId)
    return NextResponse.json({ jobId, job: await videoJobView(admin, job), nodesCharged: nodes })
  } catch (error) {
    console.error('[video/jobs] envio falhou:', { jobId, error })
    if (created && jobId) {
      const { error: refundError } = await admin.rpc('fail_video_job', {
        p_job_id: jobId, p_message: 'Falha ao iniciar a geração',
      })
      if (refundError) console.error('[video/jobs] estorno falhou:', { jobId, refundError })
    }
    return NextResponse.json({ error: 'Falha ao iniciar a geração. Os nodes foram devolvidos.' }, { status: 500 })
  }
}

export async function GET(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  const requestId = req.nextUrl.searchParams.get('requestId')
  if (requestId && !UUID_RE.test(requestId)) {
    return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 })
  }
  const admin = createAdminClient()
  let query = admin.from('video_jobs').select('*').eq('user_id', user.id)
  query = requestId
    ? query.eq('client_request_id', requestId)
    : query.in('status', ['submitting', 'processing'])
  const { data, error } = await query
    .order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error) return NextResponse.json({ error: 'Falha ao consultar vídeo' }, { status: 500 })
  return NextResponse.json({ job: data ? await videoJobView(admin, data) : null })
}
