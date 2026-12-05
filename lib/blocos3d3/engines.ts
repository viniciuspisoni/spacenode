// Blocos 3D 3.0 · fila do fal. SERVER-ONLY (FAL_KEY).
//
// submit devolve o request_id; status diz IN_QUEUE/IN_PROGRESS/COMPLETED; o
// result entrega o GLB. Uma geração que falhou aparece como COMPLETED no
// status e o result() lança 4xx: aí é falha do motor (estorna). Rede, 429 e
// 5xx são transitórios (o poll tenta de novo).
//
// Cada motor nomeia a saída do seu jeito (Tripo: model_urls.pbr_model e
// model_mesh; Rodin e Hyper3D: model_mesh; Meshy: model_glb; TRELLIS:
// model_glb). A extração prefere o GLB com PBR e cai em qualquer .glb.

import { fal } from '@fal-ai/client'
import { BLOCOS3D3_ENGINES, type Blocos3D3EngineId } from './config'
import type { DimsCm } from './shared'

fal.config({ credentials: process.env.FAL_KEY })

export function engineConfigured(): boolean {
  return !!process.env.FAL_KEY
}

/** Endpoint efetivo: com mais de uma foto, o multiview do motor (se houver). */
export function endpointFor(engine: Blocos3D3EngineId, imageCount: number): string {
  const spec = BLOCOS3D3_ENGINES[engine]
  return imageCount > 1 && spec.multi ? spec.multi : spec.single
}

export async function submitBlock(
  engine: Blocos3D3EngineId,
  images: string[],
  dimsCm: DimsCm | null,
): Promise<{ requestId: string; endpoint: string }> {
  const spec = BLOCOS3D3_ENGINES[engine]
  const usable = images.slice(0, spec.maxImages)
  const endpoint = endpointFor(engine, usable.length)
  const { request_id } = await fal.queue.submit(endpoint, { input: spec.input(usable, dimsCm) })
  if (!request_id) throw new Error('fal.queue.submit sem request_id')
  return { requestId: request_id, endpoint }
}

export type BlockTaskState =
  | { status: 'processing'; queuePosition: number | null }
  | { status: 'failed'; message: string }
  | { status: 'succeeded'; glbUrl: string; previewUrl: string | null }

type FileLike = { url?: unknown; file_name?: unknown; content_type?: unknown }

const isGlbFile = (f: FileLike | null | undefined): f is FileLike & { url: string } => {
  if (!f || typeof f.url !== 'string' || !f.url.startsWith('http')) return false
  const name = typeof f.file_name === 'string' ? f.file_name : ''
  const type = typeof f.content_type === 'string' ? f.content_type : ''
  return /\.glb(\?|$)/i.test(f.url) || /\.glb$/i.test(name) || type === 'model/gltf-binary'
}

const isImageFile = (f: FileLike | null | undefined): f is FileLike & { url: string } => {
  if (!f || typeof f.url !== 'string' || !f.url.startsWith('http')) return false
  const type = typeof f.content_type === 'string' ? f.content_type : ''
  return type.startsWith('image/') || /\.(png|jpe?g|webp)(\?|$)/i.test(f.url)
}

function collectFiles(value: unknown, out: FileLike[], depth = 0): void {
  if (depth > 5 || !value || typeof value !== 'object') return
  if (Array.isArray(value)) { value.forEach(v => collectFiles(v, out, depth + 1)); return }
  const o = value as Record<string, unknown>
  if (typeof o.url === 'string') out.push(o as FileLike)
  for (const v of Object.values(o)) collectFiles(v, out, depth + 1)
}

/** GLB (com PBR quando houver) e imagem de prévia do result do motor. */
export function extractBlockOutputs(result: unknown): { glbUrl: string | null; previewUrl: string | null } {
  const root = (result ?? {}) as Record<string, unknown>
  const urls = (root.model_urls ?? {}) as Record<string, FileLike | null>
  const preferred: (FileLike | null | undefined)[] = [
    urls.pbr_model, root.model_glb_pbr as FileLike, root.pbr_model as FileLike,
    urls.glb, root.model_glb as FileLike, root.model_mesh as FileLike,
  ]
  let glbUrl = preferred.find(isGlbFile)?.url ?? null
  const all: FileLike[] = []
  collectFiles(result, all)
  if (!glbUrl) glbUrl = all.find(isGlbFile)?.url as string | undefined ?? null
  const previewCandidates: (FileLike | null | undefined)[] = [
    root.rendered_image as FileLike, root.thumbnail as FileLike, root.preview_image as FileLike,
  ]
  const previewUrl = (previewCandidates.find(isImageFile) ?? all.find(isImageFile))?.url as string | undefined ?? null
  return { glbUrl, previewUrl }
}

export async function pollBlock(endpoint: string, requestId: string): Promise<BlockTaskState> {
  const status = await fal.queue.status(endpoint, { requestId, logs: false })
  if (status.status === 'IN_QUEUE') {
    const pos = (status as { queue_position?: unknown }).queue_position
    return { status: 'processing', queuePosition: typeof pos === 'number' ? pos : null }
  }
  if (status.status === 'IN_PROGRESS') return { status: 'processing', queuePosition: null }

  try {
    const { data } = await fal.queue.result(endpoint, { requestId })
    const { glbUrl, previewUrl } = extractBlockOutputs(data)
    if (!glbUrl) return { status: 'failed', message: 'A geração não devolveu um modelo 3D' }
    return { status: 'succeeded', glbUrl, previewUrl }
  } catch (err) {
    const e = err as { status?: number; body?: { detail?: unknown }; message?: string }
    const transient = e?.status === undefined || e.status === 404 || e.status === 429 || e.status >= 500
    if (transient) throw err
    const detail = e?.body?.detail
    const msg = Array.isArray(detail)
      ? (detail[0] as { msg?: string })?.msg
      : typeof detail === 'string' ? detail : e?.message
    return { status: 'failed', message: msg || 'A geração falhou no motor' }
  }
}
