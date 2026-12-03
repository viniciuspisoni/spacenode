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

export class Edit3SelectionEmpty extends Error {
  constructor() { super('seleção vazia') }
}

function falReady() {
  if (!process.env.FAL_KEY) throw new Error('falta FAL_KEY')
  fal.config({ credentials: process.env.FAL_KEY })
}

async function fetchBuf(url: string): Promise<Buffer> {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`download da máscara ${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}

/** SAM 3 por texto: junta as máscaras com nota ≥ 0,3 (ou a melhor, se nenhuma passa). */
async function sam3(imageUrl: string, prompt: string, w: number, h: number): Promise<Uint8Array> {
  falReady()
  const r = await fal.subscribe('fal-ai/sam-3/image', {
    input: { image_url: imageUrl, prompt, apply_mask: false, return_multiple_masks: true, max_masks: 3, include_scores: true } as never,
  })
  const data = r.data as { masks?: Array<{ url: string }>; scores?: number[] }
  const masks = data.masks ?? []
  const scores = data.scores ?? masks.map(() => 1)
  let idx = masks.map((_, i) => i).filter(i => (scores[i] ?? 0) >= 0.3)
  if (!idx.length && masks.length) idx = [scores.indexOf(Math.max(...scores))]
  let m = new Uint8Array(w * h)
  for (const i of idx) m = union(m, await maskFromImage(await fetchBuf(masks[i].url), w, h)) as Uint8Array<ArrayBuffer>
  return m
}

async function evf(imageUrl: string, prompt: string, w: number, h: number): Promise<Uint8Array> {
  falReady()
  const r = await fal.subscribe('fal-ai/evf-sam', { input: { image_url: imageUrl, prompt, mask_only: true, fill_holes: true } as never })
  const url = (r.data as { image?: { url: string } }).image?.url
  return url ? maskFromImage(await fetchBuf(url), w, h) : new Uint8Array(w * h)
}

export interface Edit3Selection {
  mask: Uint8Array
  /** Por onde a seleção saiu, para o registro. */
  via: 'sam3' | 'evf' | 'sam3-simples' | 'caixa' | 'manual'
  /** Quantas chamadas pagas de seleção foram feitas. */
  calls: number
}

/** Seleção automática pelo texto, com reserva. Lança Edit3SelectionEmpty. */
export async function selectByText(
  imageUrl: string, alvoEn: string, alvoSimplesEn: string, w: number, h: number,
): Promise<Edit3Selection> {
  let calls = 0
  const tries: Array<[Edit3Selection['via'], () => Promise<Uint8Array>]> = [
    ['sam3', () => sam3(imageUrl, alvoEn, w, h)],
    ['evf', () => evf(imageUrl, alvoEn, w, h)],
  ]
  if (alvoSimplesEn && alvoSimplesEn.toLowerCase() !== alvoEn.toLowerCase()) {
    tries.push(['sam3-simples', () => sam3(imageUrl, alvoSimplesEn, w, h)])
  }
  for (const [via, run] of tries) {
    if (!alvoEn) break
    calls++
    try {
      const m = await run()
      if (coverage(m) >= EDIT3_MIN_SELECTION) return { mask: m, via, calls }
    } catch (err) {
      console.warn(`[edit3] seleção ${via} falhou:`, String((err as Error)?.message ?? err).slice(0, 160))
    }
  }
  throw new Edit3SelectionEmpty()
}

export function selectByBox(box: [number, number, number, number], w: number, h: number): Edit3Selection {
  return { mask: boxMask(box, w, h), via: 'caixa', calls: 0 }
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
