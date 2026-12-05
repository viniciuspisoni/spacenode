// GET /api/blocos3d3/[jobId] — acompanha e finaliza um bloco 3.0.
//
// A tela consulta a cada poucos segundos enquanto status = 'processing'. Este
// endpoint é quem transiciona o job:
//   motor ainda trabalhando → atualiza a fase (fila / gerando) e devolve
//   motor pronto            → pega a trava de finalização (options.finalize_lease,
//                             UPDATE condicional), baixa o GLB, monta o bloco
//                             (processBlock: eixo, medidas, origem, versão leve
//                             e de render), sobe os dois GLBs e a prévia no
//                             `spacenode-media` e marca completed
//   motor falhou / modelo ilegível / preso há 1 h → failed + estorno único
//                             (claim por UPDATE condicional, refunded só depois
//                             do estorno confirmado)
// Erro transitório (rede, 5xx, upload) não transiciona: a trava vence em
// poucos minutos e o próximo poll tenta de novo.

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { refundNodes } from '@/lib/billing/refund-nodes'
import { canUseBlocos3D3 } from '@/lib/blocos3d3/access'
import { BLOCOS3D3_ENGINES, type Blocos3D3EngineId } from '@/lib/blocos3d3/config'
import { pollBlock } from '@/lib/blocos3d3/engines'
import { GlbReadError } from '@/lib/blocos3d3/mesh/glb-read'
import { processBlock } from '@/lib/blocos3d3/process'
import { cmToM, normalizeBlockInfo, normalizeDimsCm, type Blocos3D3Phase } from '@/lib/blocos3d3/shared'
import {
  BLOCOS3D3_BUCKET, BLOCOS3D3_COLUMNS, isV3, toBlocos3D3View,
  type Blocos3D3JobRow, type Blocos3D3Options,
} from '@/lib/blocos3d3/view'

// Baixar (dezenas de MB), montar e subir o bloco cabe com folga em 5 min.
export const maxDuration = 300

const STALE_JOB_MS = 60 * 60 * 1000
const LEASE_MS = 4 * 60 * 1000
const MAX_MODEL_BYTES = 150 * 1024 * 1024
const ALLOWED_SOURCE_HOSTS = ['fal.media', 'fal.run', 'fal.ai']

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Params = { params: Promise<{ jobId: string }> }
type Admin = ReturnType<typeof createAdminClient>
type Row = Blocos3D3JobRow & { options: Blocos3D3Options }

export async function GET(_req: NextRequest, { params }: Params) {
  const { jobId } = await params
  if (!UUID_RE.test(jobId)) return NextResponse.json({ error: 'Bloco não encontrado' }, { status: 404 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const admin = createAdminClient()
  if (!(await canUseBlocos3D3(admin, user))) return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })

  const { data, error } = await supabase
    .from('blocos3d_jobs')
    .select(BLOCOS3D3_COLUMNS)
    .eq('id', jobId)
    .maybeSingle()
  if (error) {
    console.error('[blocos3d3/poll] leitura falhou:', error)
    return NextResponse.json({ error: 'Falha ao consultar o bloco' }, { status: 500 })
  }
  const row = data as unknown as Blocos3D3JobRow | null
  if (!row || !isV3(row.options)) return NextResponse.json({ error: 'Bloco não encontrado' }, { status: 404 })
  const job = row as Row

  if (job.status !== 'processing') return emit(admin, job)
  if (!job.provider_task_id) {
    await failJob(admin, job, 'Bloco sem geração registrada')
    return emitFresh(admin, job)
  }

  // Outra aba está finalizando: só mostra a fase.
  const lease = job.options.finalize_lease
  if (lease && Date.parse(lease) > Date.now()) return emit(admin, job)

  try {
    const task = await pollBlock(job.engine, job.provider_task_id)

    if (task.status === 'processing') {
      if (Date.now() - Date.parse(job.created_at) > STALE_JOB_MS) {
        await failJob(admin, job, 'A geração passou do tempo limite')
        return emitFresh(admin, job)
      }
      const phase: Blocos3D3Phase = task.queuePosition != null && task.queuePosition > 0 ? 'fila' : 'gerando'
      if (phase !== job.options.phase) {
        const options = { ...job.options, phase }
        await admin.from('blocos3d_jobs').update({ options })
          .eq('id', job.id).eq('status', 'processing').is('options->>finalize_lease', null)
        job.options = options
      }
      return emit(admin, job)
    }

    if (task.status === 'failed') {
      await failJob(admin, job, task.message)
      return emitFresh(admin, job)
    }

    // ── Pronto no motor: finaliza com trava ───────────────────────────────────
    const claimed = await claimFinalize(admin, job)
    if (!claimed) return emitFresh(admin, job)
    job.options = claimed

    let glb: Uint8Array
    try {
      glb = await download(task.glbUrl)
    } catch (e) {
      console.error('[blocos3d3/poll] download do GLB falhou (tenta de novo):', (e as Error)?.message)
      return emit(admin, job)
    }

    const info = normalizeBlockInfo(job.options.info)
    const engineKey = job.options.engine_key as Blocos3D3EngineId
    let out: Awaited<ReturnType<typeof processBlock>>
    try {
      out = await processBlock({
        glb,
        name: info.name,
        userDims: cmToM(normalizeDimsCm(job.options.dims_cm)),
        engineMetric: BLOCOS3D3_ENGINES[engineKey]?.metric ?? false,
        frontYawDeg: BLOCOS3D3_ENGINES[engineKey]?.frontYawDeg ?? 0,
        estimatedDims: cmToM(info.estimateCm),
      })
    } catch (e) {
      // Modelo ilegível não melhora com outra tentativa: falha e estorna.
      const msg = e instanceof GlbReadError ? e.message : (e as Error)?.message
      console.error('[blocos3d3/poll] montagem do bloco falhou:', msg)
      await failJob(admin, job, 'Não deu para montar o bloco a partir do modelo gerado')
      return emitFresh(admin, job)
    }

    const base = `${job.user_id}/blocos3d3/${job.id}`
    const liteKey = `${base}/bloco-leve.glb`
    const detailKey = `${base}/bloco-render.glb`
    const [liteOk, detailOk, previewKey] = await Promise.all([
      upload(admin, liteKey, out.lite, 'model/gltf-binary'),
      upload(admin, detailKey, out.detail, 'model/gltf-binary'),
      task.previewUrl ? rehostPreview(admin, task.previewUrl, base) : Promise.resolve(null),
    ])
    if (!liteOk) return emit(admin, job) // a trava vence e o próximo poll refaz

    const options: Blocos3D3Options = {
      ...job.options,
      phase: undefined,
      finalize_lease: null,
      preview_url: task.previewUrl,
      result: {
        detail_key: detailOk ? detailKey : null,
        dims: out.dims,
        dims_source: out.stats.dimsSource,
        stretch: out.stats.stretch,
        lite_triangles: out.stats.liteTriangles,
        detail_triangles: out.stats.detailTriangles,
        source_triangles: out.stats.sourceTriangles,
        rotated_deg: out.stats.rotatedDeg,
        process_ms: out.stats.ms,
      },
    }
    const { data: updated } = await admin
      .from('blocos3d_jobs')
      .update({
        status: 'completed',
        progress: 100,
        model_glb_key: liteKey,
        thumbnail_key: previewKey,
        provider_model_urls: { glb: task.glbUrl, ...(task.previewUrl ? { thumbnail: task.previewUrl } : {}) },
        options,
        completed_at: new Date().toISOString(),
      })
      .eq('id', job.id)
      .eq('status', 'processing')
      .select(BLOCOS3D3_COLUMNS)
    const winner = updated?.[0] as unknown as Row | undefined
    return winner ? emit(admin, winner) : emitFresh(admin, job)
  } catch (err) {
    console.error('[blocos3d3/poll] erro transitório:', (err as Error)?.message ?? err)
    return emit(admin, job)
  }
}

async function emit(admin: Admin, job: Blocos3D3JobRow) {
  return NextResponse.json({ job: await toBlocos3D3View(admin, job) })
}

async function emitFresh(admin: Admin, job: Blocos3D3JobRow) {
  const { data } = await admin.from('blocos3d_jobs').select(BLOCOS3D3_COLUMNS).eq('id', job.id).maybeSingle()
  return emit(admin, (data as unknown as Blocos3D3JobRow) ?? job)
}

/** Trava de finalização: UPDATE condicional na trava que lemos. */
async function claimFinalize(admin: Admin, job: Row): Promise<Blocos3D3Options | null> {
  const prev = job.options.finalize_lease ?? null
  if (prev && Date.parse(prev) > Date.now()) return null
  const next: Blocos3D3Options = {
    ...job.options,
    phase: 'finalizando',
    finalize_lease: new Date(Date.now() + LEASE_MS).toISOString(),
  }
  const base = admin.from('blocos3d_jobs').update({ options: next }).eq('id', job.id).eq('status', 'processing')
  const { data } = await (prev ? base.eq('options->>finalize_lease', prev) : base.is('options->>finalize_lease', null)).select('id')
  return data && data.length ? next : null
}

function allowedSource(url: string): boolean {
  try {
    const h = new URL(url).host.toLowerCase()
    return ALLOWED_SOURCE_HOSTS.some(a => h === a || h.endsWith(`.${a}`))
  } catch {
    return false
  }
}

async function download(url: string): Promise<Uint8Array> {
  if (!allowedSource(url)) throw new Error('origem do modelo fora da lista')
  const res = await fetch(url)
  if (!res.ok) throw new Error(`download ${res.status}`)
  const buf = new Uint8Array(await res.arrayBuffer())
  if (!buf.byteLength || buf.byteLength > MAX_MODEL_BYTES) throw new Error(`tamanho fora do limite: ${buf.byteLength}`)
  return buf
}

async function upload(admin: Admin, key: string, data: Uint8Array, contentType: string): Promise<boolean> {
  const { error } = await admin.storage.from(BLOCOS3D3_BUCKET).upload(key, data, { contentType, upsert: true })
  if (error) console.error('[blocos3d3/poll] upload falhou:', error.message, key)
  return !error
}

/** Prévia do motor (best-effort): sem ela, a tela usa a foto. */
async function rehostPreview(admin: Admin, url: string, base: string): Promise<string | null> {
  try {
    const bytes = await download(url)
    const ext = url.match(/\.(png|jpe?g|webp)(\?|$)/i)?.[1]?.toLowerCase().replace('jpeg', 'jpg') ?? 'png'
    const mime = ext === 'webp' ? 'image/webp' : ext === 'jpg' ? 'image/jpeg' : 'image/png'
    const key = `${base}/previa.${ext}`
    return (await upload(admin, key, bytes, mime)) ? key : null
  } catch (e) {
    console.warn('[blocos3d3/poll] prévia não re-hospedada:', (e as Error)?.message)
    return null
  }
}

/** failed + estorno uma única vez (o UPDATE condicional é o claim). */
async function failJob(admin: Admin, job: Blocos3D3JobRow, message: string) {
  const { data: claimed } = await admin
    .from('blocos3d_jobs')
    .update({ status: 'failed', error_message: message, completed_at: new Date().toISOString() })
    .eq('id', job.id)
    .eq('status', 'processing')
    .select('id')
  const won = !!claimed && claimed.length > 0
  if (!won || !job.charged || job.refunded || (job.nodes_cost ?? 0) <= 0) return
  const ok = await refundNodes(admin, job.user_id, job.nodes_cost ?? 0, {
    module: 'blocos3d3',
    jobTable: 'blocos3d_jobs',
    jobId: job.id,
  })
  if (ok) await admin.from('blocos3d_jobs').update({ refunded: true }).eq('id', job.id)
}
