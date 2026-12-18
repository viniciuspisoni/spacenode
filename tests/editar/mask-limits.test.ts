import { describe, expect, it } from 'vitest'
import { MAX_MASK_COVERAGE, rgbaMaskCoverage, selectionVerdict } from '@/lib/edit-v4/mask-limits'

/** Máscara RGBA opaca de n pixels, com `white` deles no valor `v`. */
function rgba(n: number, white: number, v = 255): Uint8ClampedArray {
  const d = new Uint8ClampedArray(n * 4)
  for (let i = 0; i < n; i++) {
    const c = i < white ? v : 0
    d[i * 4] = c; d[i * 4 + 1] = c; d[i * 4 + 2] = c; d[i * 4 + 3] = 255
  }
  return d
}

describe('selectionVerdict', () => {
  it('vazia, inteira e parcial', () => {
    expect(selectionVerdict(0)).toBe('empty')
    expect(selectionVerdict(NaN)).toBe('empty')
    expect(selectionVerdict(0.03)).toBe('partial')
    expect(selectionVerdict(MAX_MASK_COVERAGE)).toBe('partial')
    expect(selectionVerdict(1)).toBe('whole')
  })
})

describe('rgbaMaskCoverage', () => {
  it('conta só o canal R acima de 127, como o servidor', () => {
    expect(rgbaMaskCoverage(rgba(100, 25))).toBeCloseTo(0.25)
    expect(rgbaMaskCoverage([])).toBe(0)
  })

  // Os dois formatos que falharam em produção (out/2026).
  it('"Selecionar tudo" (100% branca) vira imagem inteira', () => {
    expect(selectionVerdict(rgbaMaskCoverage(rgba(1000, 1000)))).toBe('whole')
  })
  it('traço com Fluxo baixo (cinza 60) vira seleção vazia', () => {
    expect(selectionVerdict(rgbaMaskCoverage(rgba(1000, 40, 60)))).toBe('empty')
  })
})
