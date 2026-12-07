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
//   • formato da entrega (config.upscale3Format): foto, render e print saem
//     em JPEG q95 recomprimido aqui; desenho técnico fica no PNG do motor.
//   • a saída fica no CDN do fal, como no Ampliar clássico: um 8K passa dos
//     15 MB do bucket do SpaceNode em PNG. Todo upload no storage do fal passa
//     por uploadToFal, que repete em erro passageiro (502 no teste do dono).

import { fal } from '@fal-ai/client'
import sharp from 'sharp'
import { observeApiCall } from '@/lib/costs/observe'
import { fetchStorageBuffer } from '@/lib/storage/fetch'
import { UPSCALE3_ENGINES, UPSCALE3_JPEG, upscale3Attempts, type Upscale3EngineId, type Upscale3Format } from './config'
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
  /** Formato entregue (pode ser PNG num pedido JPEG, se a recompressão falhar). */
  format: Upscale3Format
  /** Tamanho do PNG que o motor devolveu, antes da recompressão. */
  masterBytes: number
  /** Tempo de ajuste + recompressão + re-hospedagem; 0 quando a saída do motor vai direto. */
  encodeMs: number
  /** Tentativas de re-hospedagem no fal (0 quando a saída do motor vai direto). */
  uploadTries: number
  /** Por que a recompressão caiu no PNG do motor; null quando não caiu. */
  encodeError: string | null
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

/** Espera antes de cada nova tentativa de upload: 3 tentativas no total. */
export const UPSCALE3_UPLOAD_RETRY_MS = [700, 2000] as const

const errorText = (err: unknown) => String((err as Error)?.message ?? err)

/** 5xx, 408, 429 e erro sem status (rede) passam; os outros 4xx não mudam repetindo. */
export function isRetryableUpload(err: unknown): boolean {
  const status = (err as { status?: unknown })?.status
  return typeof status !== 'number' || status >= 500 || status === 408 || status === 429
}

/**
 * Repete um upload que falhou por erro passageiro. No teste do dono (04/12)
 * o storage do fal devolveu 502 numa re-hospedagem, e o mesmo arquivo subiu 4
 * de 4 vezes logo depois.
 */
export async function uploadWithRetry(
  upload: () => Promise<string>,
  delaysMs: readonly number[] = UPSCALE3_UPLOAD_RETRY_MS,
): Promise<{ url: string; tries: number }> {
  for (let i = 0; ; i++) {
    try {
      return { url: await upload(), tries: i + 1 }
    } catch (err) {
      if (i >= delaysMs.length || !isRetryableUpload(err)) throw err
      console.warn(`[upscale3] upload no fal falhou (tentativa ${i + 1}), repetindo:`, errorText(err).slice(0, 160))
      await new Promise(resolve => setTimeout(resolve, delaysMs[i]))
    }
  }
}

/** Sobe um arquivo no storage do fal, com as novas tentativas de uploadWithRetry. */
export function uploadToFal(file: File) {
  return uploadWithRetry(() => fal.storage.upload(file))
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

/**
 * O arquivo entregue: estica ao tamanho pedido quando `stretch` e codifica no
 * formato da entrega. JPEG com os parâmetros da medição; transparência (que o
 * Bria não devolve, preserve_alpha false) cairia em branco, não em preto.
 */
export async function encodeDelivery(buf: Buffer, want: Upscale3Dims, stretch: boolean, format: Upscale3Format): Promise<Buffer> {
  let img = sharp(buf)
  if (stretch) img = img.resize(want.width, want.height, { fit: 'fill', kernel: 'lanczos3' })
  return format === 'jpeg'
    ? img.flatten({ background: '#ffffff' }).jpeg(UPSCALE3_JPEG).toBuffer()
    : img.png().toBuffer()
}

/** Baixa a saída, confere o tamanho e, se for o caso, ajusta/recomprime e re-hospeda no fal. */
async function finish(url: string, want: Upscale3Dims, format: Upscale3Format) {
  const buf = await fetchStorageBuffer(url)
  const meta = await sharp(buf).metadata()
  const got = { width: meta.width ?? 0, height: meta.height ?? 0 }
  const fix = sizeFix(got, want)
  if (fix === 'reject') throw new Error(`saída ${got.width}×${got.height}, pedido ${want.width}×${want.height}`)
  const asIs = {
    url, width: got.width, height: got.height, bytes: buf.byteLength, format: 'png' as const,
    masterBytes: buf.byteLength, encodeMs: 0, uploadTries: 0, encodeError: null, resized: false,
  }
  if (fix === null && format === 'png') return asIs

  const started = Date.now()
  try {
    const out = await encodeDelivery(buf, want, fix === 'stretch', format)
    const [ext, type] = format === 'jpeg' ? ['jpg', 'image/jpeg'] : ['png', 'image/png']
    const rehosted = await uploadToFal(new File([new Uint8Array(out)], `ampliada.${ext}`, { type }))
    return {
      url: rehosted.url, width: want.width, height: want.height, bytes: out.byteLength, format,
      masterBytes: buf.byteLength, encodeMs: Date.now() - started, uploadTries: rehosted.tries,
      encodeError: null, resized: fix === 'stretch',
    }
  } catch (err) {
    // Ampliação pronta e no tamanho certo: uma falha só na recompressão entrega
    // o PNG do motor em vez de estornar o pedido. O motivo vai para o Histórico.
    if (fix === null) {
      const reason = errorText(err).slice(0, 200)
      console.warn('[upscale3] recompressão falhou, entrega o PNG do motor:', reason)
      return { ...asIs, encodeMs: Date.now() - started, encodeError: reason }
    }
    throw err
  }
}

export async function runUpscale3(req: {
  imageUrl: string
  input: Upscale3Dims
  factor: Upscale3Factor
  engine: Upscale3EngineId
  format: Upscale3Format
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
      const done = await finish(out.url, want, req.format)
      attempts.push({ engine: id, ok: true, ms: Date.now() - started, requestId, error: null })
      return { engine: id, endpoint: spec.endpoint, requestId, estUsd, attempts, ...done }
    } catch (err) {
      const message = errorText(err).slice(0, 300)
      console.error(`[upscale3] motor ${id} falhou:`, message)
      attempts.push({ engine: id, ok: false, ms: Date.now() - started, requestId, error: message })
    }
  }
  throw new Upscale3Error(attempts.at(-1)?.error ?? 'falha', attempts)
}
