// Ampliar 3.0 · chamada aos motores. SERVER-ONLY (fal + sharp): importar só
// da rota /api/upscale3.
//
// Por pedido: o motor escolhido (config.chooseUpscale3Engine) e, se ele
// falhar, o Bria. Depois confere a saída de verdade, baixando o arquivo:
//   • tamanho exato = entrada × fator. O SeedVR2 arredonda as medidas para
//     múltiplos de 16 (uma planta de 1000×707 em 4× sai 4000×2832, não
//     4000×2828); a correção é esticar de volta para o tamanho pedido, que o
//     bench mediu como o certo. Uma diferença maior que 3% não é
//     arredondamento: o pedido falha e o usuário é estornado, em vez de
//     receber uma imagem esticada com cara de ampliada.
//   • a saída fica no CDN do fal, como no Ampliar clássico: um 4× em PNG passa
//     fácil dos 15 MB do bucket do SpaceNode.

import { fal } from '@fal-ai/client'
import sharp from 'sharp'
import { observeApiCall } from '@/lib/costs/observe'
import { fetchStorageBuffer } from '@/lib/storage/fetch'
import { UPSCALE3_ENGINES, upscale3Attempts, type Upscale3EngineId } from './config'
import { outputDims, type Upscale3Dims, type Upscale3Factor } from './scale'

fal.config({ credentials: process.env.FAL_KEY })

// Bria ~10 s e SeedVR2 ~30 s no bench. Duas tentativas cabem nos 300 s da rota.
const CALL_TIMEOUT_MS = 120_000
/** Diferença de tamanho que ainda é arredondamento do motor (por lado). */
export const UPSCALE3_SIZE_TOLERANCE = 0.03

export interface Upscale3Attempt {
  engine: Upscale3EngineId
  ok: boolean
  ms: number
  requestId: string | null
  error: string | null
}

export interface Upscale3Output {
  engine: Upscale3EngineId
  endpoint: string
  url: string
  requestId: string | null
  width: number
  height: number
  bytes: number
  /** A saída veio fora do tamanho exato e foi ajustada (SeedVR2). */
  resized: boolean
  estUsd: number
  attempts: Upscale3Attempt[]
}

export class Upscale3Error extends Error {
  constructor(message: string, readonly attempts: Upscale3Attempt[]) {
    super(message)
  }
}

/** Ajuste de tamanho necessário? null = já está exato; 'reject' = longe demais. */
export function sizeFix(got: Upscale3Dims, want: Upscale3Dims): null | 'stretch' | 'reject' {
  if (got.width === want.width && got.height === want.height) return null
  const dw = Math.abs(got.width - want.width) / want.width
  const dh = Math.abs(got.height - want.height) / want.height
  return dw <= UPSCALE3_SIZE_TOLERANCE && dh <= UPSCALE3_SIZE_TOLERANCE ? 'stretch' : 'reject'
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([p, new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error(`timeout ${ms} ms`)), ms) })])
  } finally { if (t) clearTimeout(t) }
}

interface FalImageOutput {
  image?: { url?: string }
  images?: { url?: string }[]
}

async function callEngine(id: Upscale3EngineId, imageUrl: string, factor: Upscale3Factor, estUsd: number) {
  const spec = UPSCALE3_ENGINES[id]
  const result = await observeApiCall(
    { provider: 'fal', endpoint: spec.endpoint, context: `upscale3/${id}` },
    () => withTimeout(
      fal.subscribe(spec.endpoint, { input: { image_url: imageUrl, ...spec.params(factor) } as never }) as Promise<{ data: unknown; requestId?: string }>,
      CALL_TIMEOUT_MS,
    ),
    r => ({ requestId: r.requestId ?? null, usd: estUsd }),
  )
  const data = result.data as FalImageOutput
  const url = data.image?.url ?? data.images?.[0]?.url
  if (!url) throw new Error('resposta sem imagem')
  return { url, requestId: result.requestId ?? null }
}

/** Baixa a saída, confere o tamanho e, se for o caso, ajusta e re-hospeda no fal. */
async function finish(url: string, want: Upscale3Dims) {
  const buf = await fetchStorageBuffer(url)
  const meta = await sharp(buf).metadata()
  const got = { width: meta.width ?? 0, height: meta.height ?? 0 }
  const fix = sizeFix(got, want)
  if (fix === null) return { url, width: got.width, height: got.height, bytes: buf.byteLength, resized: false }
  if (fix === 'reject') throw new Error(`saída ${got.width}×${got.height}, pedido ${want.width}×${want.height}`)

  const png = await sharp(buf)
    .resize(want.width, want.height, { fit: 'fill', kernel: 'lanczos3' })
    .png()
    .toBuffer()
  const rehosted = await fal.storage.upload(new File([new Uint8Array(png)], 'ampliada.png', { type: 'image/png' }))
  return { url: rehosted, width: want.width, height: want.height, bytes: png.byteLength, resized: true }
}

export async function runUpscale3(req: {
  imageUrl: string
  input: Upscale3Dims
  factor: Upscale3Factor
  engine: Upscale3EngineId
}): Promise<Upscale3Output> {
  const want = outputDims(req.input, req.factor)
  const attempts: Upscale3Attempt[] = []

  for (const id of upscale3Attempts(req.engine)) {
    const started = Date.now()
    const spec = UPSCALE3_ENGINES[id]
    const estUsd = spec.estUsd(want)
    let requestId: string | null = null
    try {
      const out = await callEngine(id, req.imageUrl, req.factor, estUsd)
      requestId = out.requestId
      const done = await finish(out.url, want)
      attempts.push({ engine: id, ok: true, ms: Date.now() - started, requestId, error: null })
      return { engine: id, endpoint: spec.endpoint, requestId, estUsd, attempts, ...done }
    } catch (err) {
      const message = String((err as Error)?.message ?? err).slice(0, 300)
      console.error(`[upscale3] motor ${id} falhou:`, message)
      attempts.push({ engine: id, ok: false, ms: Date.now() - started, requestId, error: message })
    }
  }
  throw new Upscale3Error(attempts.at(-1)?.error ?? 'falha', attempts)
}
