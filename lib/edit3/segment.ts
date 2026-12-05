// Editar 3.0 — seleção automática. SERVER-ONLY.
//
// Do bench de seleção (01/12): o SAM 3 por texto acertou 20/20 com o alvo
// escrito à mão e 19/20 com o alvo escrito pela IA. A falha (alvo específico
// demais, "rattan cabinet doors" voltando vazio) tem reserva: EVF-SAM2 com o
// mesmo alvo, depois o SAM 3 com o substantivo simples. As regras por tipo
// (remover = retângulo com folga; peça fina engrossa) vêm do bench de edição.

import { fal } from '@fal-ai/client'
import { EDIT3_MIN_SELECTION, type Edit3Kind } from './config'
import { boxMask, coverage, grow, maskFromImage, removalMask, thinness, union } from './region'

// Limite de tempo. Normal é 3–9 s por chamada; uma vez o SAM 3 + EVF somaram
// 81 s na conferência. Cada tentativa tem 20 s e a seleção inteira 40 s; se
// estourar, a tela pede a marcação com o pincel (mesmo caminho da seleção vazia).
const ATTEMPT_MS = 20_000
const TOTAL_MS = 40_000

function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, ms: number, parent: AbortSignal): Promise<T> {
  const signal = AbortSignal.any([AbortSignal.timeout(ms), parent])
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error('tempo esgotado'))
    if (signal.aborted) return onAbort()
    signal.addEventListener('abort', onAbort, { once: true })
    run(signal).then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

export class Edit3SelectionEmpty extends Error {
  constructor() { super('seleção vazia') }
}

function falReady() {
  if (!process.env.FAL_KEY) throw new Error('falta FAL_KEY')
  fal.config({ credentials: process.env.FAL_KEY })
}

async function fetchBuf(url: string, signal?: AbortSignal): Promise<Buffer> {
  const r = await fetch(url, { signal })
  if (!r.ok) throw new Error(`download da máscara ${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}

/**
 * SAM 3: as máscaras com nota ≥ 0,3 (ou só a melhor, se nenhuma passa). Com
 * pontos (em px), cada clique vai como objeto próprio, como no bench de 04/12.
 */
async function sam3Masks(
  imageUrl: string, prompt: string, w: number, h: number, signal: AbortSignal, points: Array<[number, number]> = [],
): Promise<Uint8Array[]> {
  falReady()
  const input: Record<string, unknown> = {
    image_url: imageUrl, prompt, apply_mask: false, return_multiple_masks: true, max_masks: 3, include_scores: true,
  }
  if (points.length) input.point_prompts = points.map(([x, y], i) => ({ x, y, label: 1, object_id: i + 1 }))
  const r = await fal.subscribe('fal-ai/sam-3/image', { input: input as never, abortSignal: signal })
  const data = r.data as { masks?: Array<{ url: string }>; scores?: number[] }
  const masks = data.masks ?? []
  const scores = data.scores ?? masks.map(() => 1)
  let idx = masks.map((_, i) => i).filter(i => (scores[i] ?? 0) >= 0.3)
  if (!idx.length && masks.length) idx = [scores.indexOf(Math.max(...scores))]
  return Promise.all(idx.map(async i => maskFromImage(await fetchBuf(masks[i].url, signal), w, h)))
}

const unionAll = (masks: Uint8Array[], w: number, h: number): Uint8Array =>
  masks.reduce<Uint8Array>((a, b) => union(a, b), new Uint8Array(w * h))

/** SAM 3 por texto: junta as máscaras que passaram na nota. */
async function sam3(imageUrl: string, prompt: string, w: number, h: number, signal: AbortSignal): Promise<Uint8Array> {
  return unionAll(await sam3Masks(imageUrl, prompt, w, h, signal), w, h)
}

async function evf(imageUrl: string, prompt: string, w: number, h: number, signal: AbortSignal): Promise<Uint8Array> {
  falReady()
  const r = await fal.subscribe('fal-ai/evf-sam', { input: { image_url: imageUrl, prompt, mask_only: true, fill_holes: true } as never, abortSignal: signal })
  const url = (r.data as { image?: { url: string } }).image?.url
  return url ? maskFromImage(await fetchBuf(url, signal), w, h) : new Uint8Array(w * h)
}

export interface Edit3Selection {
  mask: Uint8Array
  /** Por onde a seleção saiu, para o registro. */
  via: 'sam3' | 'evf' | 'sam3-simples' | 'clique' | 'caixa' | 'manual'
  /** Quantas chamadas pagas de seleção foram feitas. */
  calls: number
}

/** Seleção automática pelo texto, com reserva. Lança Edit3SelectionEmpty. */
export async function selectByText(
  imageUrl: string, alvoEn: string, alvoSimplesEn: string, w: number, h: number,
): Promise<Edit3Selection> {
  let calls = 0
  const tries: Array<[Edit3Selection['via'], (signal: AbortSignal) => Promise<Uint8Array>]> = [
    ['sam3', sig => sam3(imageUrl, alvoEn, w, h, sig)],
    ['evf', sig => evf(imageUrl, alvoEn, w, h, sig)],
  ]
  if (alvoSimplesEn && alvoSimplesEn.toLowerCase() !== alvoEn.toLowerCase()) {
    tries.push(['sam3-simples', sig => sam3(imageUrl, alvoSimplesEn, w, h, sig)])
  }
  const total = AbortSignal.timeout(TOTAL_MS)
  for (const [via, run] of tries) {
    if (!alvoEn || total.aborted) break
    calls++
    try {
      const m = await withTimeout(run, ATTEMPT_MS, total)
      if (coverage(m) >= EDIT3_MIN_SELECTION) return { mask: m, via, calls }
    } catch (err) {
      console.warn(`[edit3] seleção ${via} falhou:`, String((err as Error)?.message ?? err).slice(0, 160))
    }
  }
  throw new Edit3SelectionEmpty()
}

// ── Clique para ajustar ─────────────────────────────────────────────────────
// Bench de 04/12 (docs/SPACENODE-3.0-EDITAR.md): o clique sozinho pega um
// pedaço (SAM 2: 4/20 limpas; SAM 3 só com o ponto: 2/20). O texto diz o que é,
// o clique diz qual: SAM 3 com o alvo + um ponto por clique, ficando só com as
// máscaras que cobrem algum clique = 20/20. Resolve o "parede do fundo" que
// pintou todas as paredes no smoke de 03/12.

/** Clique na imagem, normalizado de 0 a 1: [x, y]. */
export type Edit3Click = [number, number]

export const EDIT3_MAX_CLICKS = 8

/** Cliques vindos da tela: pares de números dentro da imagem, até 8. */
export function parseEdit3Clicks(raw: unknown): Edit3Click[] {
  if (!Array.isArray(raw)) return []
  const out: Edit3Click[] = []
  for (const p of raw) {
    if (out.length >= EDIT3_MAX_CLICKS) break
    if (!Array.isArray(p) || p.length !== 2) continue
    const [x, y] = p
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) continue
    if (x < 0 || x > 1 || y < 0 || y > 1) continue
    out.push([x, y])
  }
  return out
}

/** A máscara tem algo numa janela de ±r px em volta de (x, y)? O clique raramente cai certinho dentro. */
export function hitNear(mask: Uint8Array, w: number, h: number, x: number, y: number, r: number): boolean {
  const cx = Math.round(x), cy = Math.round(y)
  for (let yy = Math.max(0, cy - r); yy <= Math.min(h - 1, cy + r); yy++) {
    for (let xx = Math.max(0, cx - r); xx <= Math.min(w - 1, cx + r); xx++) {
      if (mask[yy * w + xx] > 127) return true
    }
  }
  return false
}

/**
 * Fica só com as máscaras que cobrem algum clique (folga de 1% do lado menor,
 * mínimo 3 px). Se nenhuma cobre, devolve todas: a tela mostra a área antes de
 * cobrar, e o usuário clica de novo ou usa o pincel.
 */
export function keepClicked(masks: Uint8Array[], clicks: Edit3Click[], w: number, h: number): Uint8Array[] {
  const r = Math.max(3, Math.round(Math.min(w, h) * 0.01))
  const kept = masks.filter(m => clicks.some(([x, y]) => hitNear(m, w, h, x * (w - 1), y * (h - 1), r)))
  return kept.length ? kept : masks
}

/**
 * Seleção pelo clique + texto. Tenta o alvo, depois o substantivo simples e, por
 * último, só o ponto (pega um pedaço, mas o usuário vê antes de pagar). Mesmos
 * limites de tempo da seleção por texto. Lança Edit3SelectionEmpty.
 */
export async function selectByClick(
  imageUrl: string, alvoEn: string, alvoSimplesEn: string, clicks: Edit3Click[], w: number, h: number,
): Promise<Edit3Selection> {
  if (!clicks.length) throw new Edit3SelectionEmpty()
  const points = clicks.map(([x, y]) => [Math.round(x * (w - 1)), Math.round(y * (h - 1))] as [number, number])
  const texts = [...new Set([alvoEn, alvoSimplesEn].map(p => p.trim()).filter(Boolean))]
  const prompts = [...texts, '']
  const total = AbortSignal.timeout(TOTAL_MS)
  let calls = 0
  for (const prompt of prompts) {
    if (total.aborted) break
    calls++
    try {
      const masks = await withTimeout(sig => sam3Masks(imageUrl, prompt, w, h, sig, points), ATTEMPT_MS, total)
      const m = unionAll(keepClicked(masks, clicks, w, h), w, h)
      if (coverage(m) >= EDIT3_MIN_SELECTION) return { mask: m, via: 'clique', calls }
    } catch (err) {
      console.warn(`[edit3] seleção por clique (${prompt || 'só o ponto'}) falhou:`, String((err as Error)?.message ?? err).slice(0, 160))
    }
  }
  throw new Edit3SelectionEmpty()
}

/**
 * A caixa do Gemini vem rente ao objeto, e o motor só pinta dentro dela: o vaso
 * saía cortado (só uma folha, 03/12). Dá folga: 1,5× na largura e 2× na altura,
 * crescendo para cima, com a base fixa onde o objeto apoia.
 */
export function insertBox(box: [number, number, number, number]): [number, number, number, number] {
  const [x0, y0, x1, y1] = box
  const bw = x1 - x0, bh = y1 - y0
  const cx = (x0 + x1) / 2
  return [Math.max(0, cx - bw * 0.75), Math.max(0, y1 - bh * 2), Math.min(1, cx + bw * 0.75), y1]
}

export function selectByBox(box: [number, number, number, number], w: number, h: number): Edit3Selection {
  return { mask: boxMask(insertBox(box), w, h), via: 'caixa', calls: 0 }
}

/**
 * Regras por tipo, aplicadas à seleção (automática ou desenhada):
 *   remover → retângulo com 4% de folga (sombra, reflexo, pontas finas)
 *   pintura/móvel → peça fina (< 60 px) ganha 6 px
 *   resto → 3 px de folga (o contorno do SAM fica rente ao objeto)
 */
export function applyKindRules(kind: Edit3Kind, mask: Uint8Array, w: number, h: number): Uint8Array {
  if (kind === 'remover') return removalMask(grow(mask, w, h, 10), w, h)
  if ((kind === 'pintura' || kind === 'movel') && thinness(mask, w, h) < 60) return grow(mask, w, h, 6)
  if (kind === 'inserir') return mask
  return grow(mask, w, h, 3)
}
