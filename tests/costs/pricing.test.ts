import { describe, expect, it } from 'vitest'
import { falGoogleImageUsd, googleImageUsageUsd } from '@/lib/costs/pricing'
describe('tariff estimates', () => {
  it('accounts for fal output count, resolution and optional search/thinking', () => {
    expect(falGoogleImageUsd('fal-ai/nano-banana-pro/edit', { resolution: '4K', enable_web_search: true }, 2)).toBeCloseTo(0.615)
    expect(falGoogleImageUsd('fal-ai/nano-banana-2/edit', { resolution: '2K', thinking_level: 'high' }, 1)).toBeCloseTo(0.122)
    expect(falGoogleImageUsd('fal-ai/nano-banana-2/edit', { resolution: '0.5K' }, 1)).toBeCloseTo(0.06)
  })
  it('prices Nano Banana 2.1 on fal by tokens, matching the page table', () => {
    // Tabela da página (prompt de ~100 tokens, duas entradas 1K): 2K US$ 0,063, 4K US$ 0,138, 1K US$ 0,044.
    const twoInputs = { prompt: 'x'.repeat(400), image_urls: ['a', 'b'] }
    expect(falGoogleImageUsd('google/nano-banana-2.1/edit', { ...twoInputs, resolution: '2K' }, 1)).toBeCloseTo(0.063, 3)
    expect(falGoogleImageUsd('google/nano-banana-2.1/edit', { ...twoInputs, resolution: '4K' }, 1)).toBeCloseTo(0.138, 3)
    expect(falGoogleImageUsd('google/nano-banana-2.1/edit', twoInputs, 1)).toBeCloseTo(0.044, 3)
    // Render 3.0 em 2K: um print e um prompt de ~2.000 caracteres ≈ o estUsd do config (0,062).
    expect(falGoogleImageUsd('google/nano-banana-2.1/edit', { prompt: 'x'.repeat(2000), image_urls: ['print'], resolution: '2K' }, 1)).toBeCloseTo(0.062, 3)
    // num_images > 1: cada saída paga prompt e entradas de novo.
    expect(falGoogleImageUsd('google/nano-banana-2.1/edit', { ...twoInputs, resolution: '2K' }, 2)).toBeCloseTo(0.126, 2)
    // O Nano Banana 3 (Regulus 3.0) tem a mesma tabela do 2.1.
    for (const resolution of ['2K', '4K']) {
      expect(falGoogleImageUsd('google/nano-banana-3/edit', { ...twoInputs, resolution }, 1)).toBe(falGoogleImageUsd('google/nano-banana-2.1/edit', { ...twoInputs, resolution }, 1))
    }
    // 0.5K não existe no 2.1.
    expect(falGoogleImageUsd('google/nano-banana-2.1/edit', { resolution: '0.5K' }, 1)).toBeNull()
  })
  it('prices input, cache, image output, text and thoughts separately', () => {
    const value = googleImageUsageUsd('gemini-3.1-flash-image', { promptTokenCount: 1000, cachedContentTokenCount: 200, candidatesTokenCount: 1200, thoughtsTokenCount: 100, candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1100 }, { modality: 'TEXT', tokenCount: 100 }] })
    expect(value).toBeCloseTo((800 * 0.5 + 200 * 0.05 + 200 * 3 + 1100 * 60) / 1_000_000)
  })
  it('does not invent prices for unknown models, regions or missing modalities', () => {
    expect(googleImageUsageUsd('gemini-3.1-flash-image', { promptTokenCount: 100, candidatesTokenCount: 200 })).toBeNull()
    expect(googleImageUsageUsd('future-model', {})).toBeNull()
    expect(googleImageUsageUsd('gemini-3-pro-image', {}, 'us-central1')).toBeNull()
    expect(falGoogleImageUsd('other-endpoint', {}, 1)).toBeNull()
  })
})
