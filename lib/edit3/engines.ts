// Editar 3.0 — os motores. SERVER-ONLY.
//
// Cada chamada devolve a imagem INTEIRA, já recomposta: o motor trabalha num
// recorte de ~1 MP com o contorno magenta (ou com a máscara nativa, no Bria) e
// só a área selecionada volta para o render. Luz trabalha na imagem inteira.
// Pintura e exposição não chamam motor nenhum.

import { fal } from '@fal-ai/client'
import { drawSelectionOutline } from '@/lib/edit-v4/outline'
import type { Edit3Engine, Edit3Kind } from './config'
import { globalPrompt, localPrompt } from './prompt'
import {
  bboxOf, cropMask, cropPng, fitAspect, maskPng, outputSize, planCrop, recolorInMask, recompose, tonalAdjust,
  type Region,
} from './region'

const ENGINE_TIMEOUT_MS = 150_000
const ARK_BASE_URL = 'https://ark.ap-southeast.bytepluses.com/api/v3'
/** Seedream 5.5 na conta ModelArk do dono (ativado em 02/12). */
export const ARK_SEEDREAM55_MODEL = 'dola-seedream-5-5-261028'

export class Edit3EngineError extends Error {}

export interface Edit3RunInput {
  kind: Edit3Kind
  engine: Edit3Engine
  base: Buffer
  w: number
  h: number
  /** URL pública da base (luz manda a imagem inteira). */
  baseUrl: string
  /** Máscara 0/255 do tamanho da base (ausente em luz e exposição). */
  mask: Uint8Array | null
  instruction: string
  paintHex?: string | null
  sampleUrl?: string | null
  darker?: boolean
}

export interface Edit3RunOutput {
  png: Buffer
  provider: 'fal' | 'ark' | null
  model: string | null
  requestId: string | null
  /** Custo estimado da chamada ao motor, em US$. */
  usd: number
  region: Region | null
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([p, new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Edit3EngineError(`timeout ${ms} ms`)), ms) })])
  } finally { if (t) clearTimeout(t) }
}

function falReady() {
  if (!process.env.FAL_KEY) throw new Edit3EngineError('falta FAL_KEY')
  fal.config({ credentials: process.env.FAL_KEY })
}

async function falUpload(buf: Buffer, name: string): Promise<string> {
  falReady()
  return fal.storage.upload(new File([new Uint8Array(buf)], name, { type: 'image/png' }))
}

async function download(url: string): Promise<Buffer> {
  const r = await fetch(url)
  if (!r.ok) throw new Edit3EngineError(`download do resultado ${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}

async function falImage(endpoint: string, input: Record<string, unknown>): Promise<{ buf: Buffer; requestId: string | null }> {
  falReady()
  const r = await withTimeout(fal.subscribe(endpoint, { input: input as never }), ENGINE_TIMEOUT_MS)
  const d = r.data as { images?: Array<{ url: string }>; image?: { url: string } }
  const url = d.images?.[0]?.url ?? d.image?.url
  if (!url) throw new Edit3EngineError('resposta sem imagem')
  return { buf: await download(url), requestId: r.requestId ?? null }
}

/** Seedream pela ModelArk (BytePlus) direto, mesmo corpo do lib/ai/ark/seedreamEdit.ts. */
async function arkImage(prompt: string, imageUrls: string[], size: string): Promise<Buffer> {
  const key = process.env.ARK_API_KEY?.trim()
  if (!key) throw new Edit3EngineError('ARK_API_KEY não configurada')
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ENGINE_TIMEOUT_MS)
  try {
    const res = await fetch(`${(process.env.ARK_BASE_URL?.trim() || ARK_BASE_URL).replace(/\/+$/, '')}/images/generations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: process.env.ARK_SEEDREAM55_MODEL?.trim() || ARK_SEEDREAM55_MODEL,
        prompt, image: imageUrls.length === 1 ? imageUrls[0] : imageUrls, size,
        output_format: 'png', response_format: 'b64_json', watermark: false,
      }),
      signal: ctrl.signal,
    })
    const j = await res.json().catch(() => ({})) as { data?: Array<{ b64_json?: string; url?: string }>; error?: { message?: string } }
    if (!res.ok || j.error) throw new Edit3EngineError(`ark ${res.status}: ${j.error?.message ?? 'erro'}`)
    const d = j.data?.[0]
    if (d?.b64_json) return Buffer.from(d.b64_json, 'base64')
    if (d?.url) return download(d.url)
    throw new Edit3EngineError('ark: resposta sem imagem')
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw new Edit3EngineError(`ark: timeout ${ENGINE_TIMEOUT_MS} ms`)
    throw err
  } finally { clearTimeout(timer) }
}

const maiUsd = (out: { width: number; height: number }, extra = 0) =>
  (1024 * Math.max(1, (out.width * out.height) / 1_048_576) * 10 + 1024 * (1 + extra) * 2.5) / 1_000_000 + 0.0005

/**
 * Fração mínima da área com mudança forte para um inserir contar como feito.
 * Nas falhas de 03/12 ficou entre 0,000 e 0,009; num objeto de verdade passa de 0,1.
 */
export const INSERT_MIN_CHANGE = 0.05
/**
 * O mesmo para o remover: no bench (07/12) toda remoção certa mudou de 0,29 a
 * 0,52 do retângulo; devolver a imagem igual fica perto de 0.
 */
export const REMOVE_MIN_CHANGE = 0.05

const featherFor =(kind: Edit3Kind) => (kind === 'inserir' || kind === 'amostra' || kind === 'remover' ? 3 : 1.5)

/**
 * Uma opção feita área por área: cada área separada num recorte próprio, uma
 * depois da outra, sobre o resultado da anterior. Com uma área só, é o mesmo
 * que runEdit3Option.
 */
export async function runEdit3Areas(input: Edit3RunInput, areas: Uint8Array[]): Promise<Edit3RunOutput> {
  if (areas.length <= 1) return runEdit3Option(input)
  let base = input.base
  let usd = 0
  const ids: string[] = []
  let last: Edit3RunOutput | null = null
  for (const mask of areas) {
    last = await runEdit3Option({ ...input, base, mask })
    base = last.png
    usd += last.usd
    if (last.requestId) ids.push(last.requestId)
  }
  return { ...last!, png: base, usd, requestId: ids.join(',') || null, region: null }
}

/** Uma opção. */
export async function runEdit3Option(input: Edit3RunInput): Promise<Edit3RunOutput> {
  const { kind, engine, base, w, h, mask } = input

  // ── Sem motor ──────────────────────────────────────────────────────────────
  if (engine === 'tonal') {
    return { png: await tonalAdjust(base, input.darker === true), provider: null, model: 'tonal', requestId: null, usd: 0, region: null }
  }
  if (engine === 'recolor') {
    if (!mask || !input.paintHex) throw new Edit3EngineError('pintura sem seleção ou sem cor')
    const full = { left: 0, top: 0, width: w, height: h }
    const raw = await recolorInMask(base, mask, input.paintHex)
    const comp = await recompose({ base, baseW: w, mask, region: full, result: raw, feather: 1.5, matchColor: false })
    return { png: comp.png, provider: null, model: 'recolor', requestId: null, usd: 0, region: full }
  }

  // ── Imagem inteira (luz) ───────────────────────────────────────────────────
  if (engine === 'flashGlobal') {
    const { buf, requestId } = await falImage('microsoft/mai-image-2.7/flash/edit', {
      prompt: globalPrompt(input.instruction), image_urls: [input.baseUrl], resolution: '2K', output_format: 'png',
    })
    const sharp = (await import('sharp')).default
    const png = await sharp(buf).resize(w, h, { fit: 'fill' }).png().toBuffer()
    return { png, provider: 'fal', model: 'mai-image-2.7-flash', requestId, usd: 0.045, region: null }
  }

  // ── Recorte ────────────────────────────────────────────────────────────────
  if (!mask) throw new Edit3EngineError('edição local sem seleção')
  const box = bboxOf(mask, w, h)
  if (!box) throw new Edit3EngineError('seleção vazia')
  // Inserir: recorte justo (a caixa ocupa ~metade do lado), senão o objeto
  // pedido fica pequeno no recorte e o Flash devolve a imagem igual (03/12).
  const planned = kind === 'inserir' ? planCrop(box, w, h, 320, 0.5) : planCrop(box, w, h)
  const region = engine === 'flash' ? fitAspect(planned, 16 / 9, w, h) : planned
  const crop = await cropPng(base, region)
  const cmPng = await maskPng(cropMask(mask, w, region), region.width, region.height)
  const aspect = region.width / region.height

  let raw: Buffer
  let requestId: string | null = null
  let provider: 'fal' | 'ark' = 'fal'
  let model: string
  let usd: number

  if (engine === 'bria') {
    const [imageUrl, maskUrl] = await Promise.all([falUpload(crop, 'crop.png'), falUpload(cmPng, 'mask.png')])
    ;({ buf: raw, requestId } = await falImage('bria/fibo-edit-1.5/eraser', { image_url: imageUrl, mask_url: maskUrl, composite: true }))
    model = 'bria-fibo-edit-1.5-eraser'
    usd = 0.04
  } else {
    const outlined = await drawSelectionOutline(crop, cmPng)
    const outlinedUrl = await falUpload(outlined, 'outlined.png')
    const prompt = localPrompt(kind, input.instruction)
    if (engine === 'seedreamArk') {
      const out = outputSize(aspect)
      raw = await arkImage(prompt, [outlinedUrl], `${out.width}x${out.height}`)
      provider = 'ark'
      model = 'seedream-5.5'
      usd = 0.028
    } else if (engine === 'flux2pro') {
      const out = outputSize(aspect, true)
      const urls = input.sampleUrl ? [outlinedUrl, input.sampleUrl] : [outlinedUrl]
      ;({ buf: raw, requestId } = await falImage('fal-ai/flux-2-pro/edit', {
        prompt, image_urls: urls, image_size: { width: out.width, height: out.height }, output_format: 'png',
      }))
      model = 'flux-2-pro-edit'
      usd = 0.03 + 0.015 * urls.length
    } else {
      const out = outputSize(aspect)
      const urls = input.sampleUrl ? [outlinedUrl, input.sampleUrl] : [outlinedUrl]
      ;({ buf: raw, requestId } = await falImage('microsoft/mai-image-2.7/flash/edit', {
        prompt, image_urls: urls, image_size: { width: out.width, height: out.height }, output_format: 'png',
      }))
      model = 'mai-image-2.7-flash'
      usd = maiUsd(out, urls.length - 1)
    }
  }

  const comp = await recompose({
    base, baseW: w, mask, region, result: raw,
    feather: featherFor(kind),
    // Trocar cor ou acabamento muda a luz rebatida de verdade: não "corrigir".
    matchColor: kind !== 'movel',
    adoptPx: kind === 'inserir' ? Math.round(Math.max(box.width, box.height) * 0.5) : 0,
  })
  // Inserir que não desenhou nada, ou remover que não tirou nada, vira falha:
  // a rota estorna a parte desta opção.
  if (kind === 'inserir' && comp.changedFrac < INSERT_MIN_CHANGE) {
    throw new Edit3EngineError(`inserir: o motor não desenhou o objeto (mudança ${comp.changedFrac.toFixed(3)})`)
  }
  if (kind === 'remover' && comp.changedFrac < REMOVE_MIN_CHANGE) {
    throw new Edit3EngineError(`remover: o motor não tirou o objeto (mudança ${comp.changedFrac.toFixed(3)})`)
  }
  return { png: comp.png, provider, model, requestId, usd, region }
}
