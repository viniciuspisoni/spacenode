// tests/fidelity/geometry-align.test.ts
//
// Geometry score alinhado (lib/ai/fidelity/geometry-align) — a correção do
// falso negativo "score 0,00 com semântica alta" achado na Fase 0 do bake-off
// de motores. Fixtures sintéticas, nenhum fornecedor chamado.

import { describe, it, expect, beforeAll } from 'vitest'
import sharp from 'sharp'
import { computeGeometryScore } from '@/lib/ai/fidelity/geometry-score'
import { aspectWindow, computeAlignedGeometryScore, geometryAlignEnabled } from '@/lib/ai/fidelity/geometry-align'
import { renderScenePng, FAITHFUL_VARIANT, VIOLATIONS } from './fixtures'

let original: Buffer
let faithful: Buffer
let size: { width: number; height: number }

beforeAll(async () => {
  original = await renderScenePng()
  faithful = await renderScenePng(FAITHFUL_VARIANT)
  const meta = await sharp(original).metadata()
  size = { width: meta.width!, height: meta.height! }
})

/** O mesmo render, num canvas mais largo: o motor "ampliou" a cena pros lados. */
async function extendSideways(buf: Buffer, extra: number, leftShare = 0.5): Promise<Buffer> {
  const left = Math.round(extra * leftShare)
  return sharp(buf).extend({ left, right: extra - left, top: 0, bottom: 0, background: { r: 96, g: 104, b: 112, alpha: 1 } }).png().toBuffer()
}

describe('geometry score alinhado', () => {
  it('formato igual: devolve exatamente o score clássico', async () => {
    const out = await computeAlignedGeometryScore(original, faithful)
    const classic = await computeGeometryScore(original, faithful)
    expect(out.alignment).toBe('none')
    expect(out.aligned.score).toBe(classic.score)
    expect(out.raw.score).toBe(classic.score)
    expect(out.coverage).toBe(1)
  })

  it('canvas ampliado: o clássico despenca, o alinhado recupera', async () => {
    const wide = await extendSideways(faithful, Math.round(size.width * 0.6))
    const out = await computeAlignedGeometryScore(original, wide)
    const reference = await computeGeometryScore(original, faithful)
    expect(out.aspectDelta).toBeGreaterThan(0.5)
    expect(out.raw.score).toBeLessThan(0.3)
    expect(out.alignment).toBe('extended')
    expect(out.aligned.score).toBeGreaterThan(reference.score - 0.05)
    expect(out.coverage).toBe(1)
  })

  it('canvas ampliado fora do centro: acha a janela pelo deslocamento', async () => {
    const wide = await extendSideways(faithful, Math.round(size.width * 0.6), 0)
    const out = await computeAlignedGeometryScore(original, wide)
    expect(out.alignment).toBe('extended')
    expect(out.offset).toBe(0)
    expect(out.aligned.score).toBeGreaterThan(0.8)
  })

  it('cena cortada: recupera o score e avisa quanto do original sobrou', async () => {
    const win = aspectWindow(size, (size.width / size.height) * 0.7, 0.5)
    const cropped = await sharp(faithful).extract(win).png().toBuffer()
    const out = await computeAlignedGeometryScore(original, cropped)
    expect(out.raw.score).toBeLessThan(0.5)
    expect(out.alignment).toBe('cropped')
    expect(out.aligned.score).toBeGreaterThan(0.75)
    expect(out.coverage).toBeGreaterThan(0.65)
    expect(out.coverage).toBeLessThan(0.75)
  })

  it('alinhar não perdoa violação de geometria', async () => {
    const name = Object.keys(VIOLATIONS).find(k => /camera/i.test(k)) ?? Object.keys(VIOLATIONS)[0]
    const violated = await renderScenePng(VIOLATIONS[name])
    const wide = await extendSideways(violated, Math.round(size.width * 0.6))
    const out = await computeAlignedGeometryScore(original, wide)
    const classic = await computeGeometryScore(original, violated)
    // No máximo o que a violação já pontuava com o formato certo (+ folga de recorte).
    expect(out.aligned.score).toBeLessThan(classic.score + 0.05)
  })

  it('a flag nasce desligada', () => {
    const before = process.env.RENDER_GEOMETRY_ALIGN
    delete process.env.RENDER_GEOMETRY_ALIGN
    expect(geometryAlignEnabled()).toBe(false)
    process.env.RENDER_GEOMETRY_ALIGN = '1'
    expect(geometryAlignEnabled()).toBe(true)
    if (before === undefined) delete process.env.RENDER_GEOMETRY_ALIGN
    else process.env.RENDER_GEOMETRY_ALIGN = before
  })
})
