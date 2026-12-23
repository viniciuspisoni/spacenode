// Fase 0 da revisão dos motores do 3.0 (docs/REVISAO-MOTORES-3.0-2026-12-09.md):
// linha LIGHT da v2 com luminárias escolhidas, impressão digital do print e
// custo registrado do Renderizar 3.0.

import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { buildRender3Prompt, PROMPT_V2, PROMPT_V2_EXTERIOR, PROMPT_V2_TRUE_COLOUR } from '@/lib/render3/prompt'
import { printHash, printHashDistance } from '@/lib/render3/print-hash'
import { costModule } from '@/lib/costs/observe'
import { arkSeedream55Usd, falImageEstimateUsd, googleImageUsageUsd } from '@/lib/costs/pricing'

const lightLine = (text: string) => text.split('\n').find(l => l.startsWith('LIGHT:'))!

describe('v2 do Rigel com luminárias escolhidas', () => {
  const base = { projectType: 'interior' as const, light: 'original' as const, samples: [], variant: 'v2' as const }

  it('Acesas tira a linha LIGHT (que mandava manter só as luminárias "do original" e expor claro)', () => {
    const p = buildRender3Prompt({ ...base, fixtures: 'on' })
    expect(p).not.toContain('LIGHT: soft, balanced daylight')
    expect(p.startsWith('PRIORITY — ARTIFICIAL LIGHTS ON')).toBe(true)
    expect(p).toContain('NO LINE ART')
  })

  it('Apagadas também tira; de dia e em fachada também', () => {
    expect(buildRender3Prompt({ ...base, fixtures: 'off' })).not.toContain('LIGHT: soft, balanced daylight')
    expect(buildRender3Prompt({ ...base, light: 'dia', fixtures: 'on' })).not.toContain(lightLine(PROMPT_V2))
    expect(buildRender3Prompt({ ...base, projectType: 'exterior', fixtures: 'on' })).not.toContain(lightLine(PROMPT_V2_EXTERIOR))
  })

  it('manter como no original segue com a linha LIGHT', () => {
    expect(buildRender3Prompt({ ...base, fixtures: 'preserve' })).toContain(lightLine(PROMPT_V2_TRUE_COLOUR))
    expect(buildRender3Prompt({ ...base, light: 'dia', fixtures: 'preserve' })).toContain(lightLine(PROMPT_V2))
  })
})

describe('v2 do Rigel sem embranquecer o forro', () => {
  const base = { projectType: 'interior' as const, light: 'original' as const, fixtures: 'preserve' as const, samples: [], variant: 'v2' as const }
  const sample = { surface: 'the floor', palette: [{ hex: '#224433', name: 'dark green', share: 1 }] }

  it('troca só a frase de exposição', () => {
    expect(PROMPT_V2).toContain('Bright, airy exposure')
    expect(PROMPT_V2_TRUE_COLOUR).not.toContain('airy')
    expect(PROMPT_V2_TRUE_COLOUR).toContain('dark or coloured ceilings and walls stay dark or coloured')
    const rest = (t: string) => t.split('\n').map(l => l.replace(/(Bright, airy|Natural, true-to-colour) exposure:.*$/, ''))
    expect(rest(PROMPT_V2_TRUE_COLOUR)).toEqual(rest(PROMPT_V2))
  })

  it('luz do original e sem amostra: exposição fiel à cor', () => {
    const p = buildRender3Prompt(base)
    expect(p).toContain(PROMPT_V2_TRUE_COLOUR)
    expect(p).not.toContain('airy')
  })

  it('o que não foi testado fica como estava: amostra, luz de dia, fachada e a variante base', () => {
    expect(buildRender3Prompt({ ...base, samples: [sample] })).toContain(PROMPT_V2)
    expect(buildRender3Prompt({ ...base, light: 'dia' })).toContain(PROMPT_V2)
    expect(buildRender3Prompt({ ...base, projectType: 'exterior' })).toContain(PROMPT_V2_EXTERIOR)
    expect(buildRender3Prompt({ ...base, variant: 'base' })).not.toContain('true-to-colour exposure: every surface')
  })
})

describe('impressão digital do print', () => {
  async function scene(seed: number, width = 640, height = 400): Promise<Buffer> {
    // Cena sintética: faixas e blocos em posições que dependem da semente.
    const blocks = Array.from({ length: 6 }, (_, i) => {
      const x = ((seed * 97 + i * 131) % 80) / 100 * width
      const y = ((seed * 53 + i * 71) % 70) / 100 * height
      const shade = 40 + ((seed * 31 + i * 47) % 180)
      return `<rect x="${x}" y="${y}" width="${width / 5}" height="${height / 4}" fill="rgb(${shade},${shade},${shade})"/>`
    }).join('')
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#ddd"/>${blocks}</svg>`
    return sharp(Buffer.from(svg)).png().toBuffer()
  }

  it('mesmo print reenviado como JPEG e em outro tamanho → mesmo hash ou quase', async () => {
    const png = await scene(1)
    const jpg = await sharp(png).jpeg({ quality: 70 }).toBuffer()
    const half = await sharp(png).resize(320, 200).png().toBuffer()
    const a = await printHash(png)
    expect(a).toMatch(/^[0-9a-f]{16}$/)
    expect(printHashDistance(a!, (await printHash(jpg))!)).toBeLessThanOrEqual(10)
    expect(printHashDistance(a!, (await printHash(half))!)).toBeLessThanOrEqual(10)
  })

  it('outro print → distância grande', async () => {
    const a = (await printHash(await scene(1)))!
    const b = (await printHash(await scene(7)))!
    expect(printHashDistance(a, b)).toBeGreaterThan(12)
  })

  it('arquivo ilegível → null, sem lançar', async () => {
    await expect(printHash(Buffer.from('não é imagem'))).resolves.toBeNull()
    expect(printHashDistance('xyz', '0000000000000000')).toBe(64)
  })
})

describe('custo do Renderizar 3.0', () => {
  it('render3 e plan3 caem no módulo certo', () => {
    expect(costModule('render3/rigel')).toBe('Renderizar')
    expect(costModule('plan3/humanizada')).toBe('Apresentar')
  })

  it('NB 2.1 pelo Vertex: a resposta real de 09/12 (2K) dá ~US$ 0,066', () => {
    const usage = {
      promptTokenCount: 1146, candidatesTokenCount: 1680, thoughtsTokenCount: 1017,
      candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1680 }],
    }
    const usd = googleImageUsageUsd('gemini-nano-banana-2.1', usage)!
    expect(usd).toBeCloseTo((1146 * 1.5 + 1017 * 7.5 + 1680 * 30) / 1_000_000, 6)
    expect(usd).toBeGreaterThan(0.05)
    expect(usd).toBeLessThan(0.08)
  })

  it('MAI 2.7 Flash a 2K com 2 imagens de entrada fica em centavos', () => {
    const usd = falImageEstimateUsd('microsoft/mai-image-2.7/flash/edit',
      { prompt: 'x'.repeat(4000), image_urls: ['a', 'b'] }, [{ width: 2048, height: 1152 }])!
    // 1000 tokens de texto + 2 × 1024 de entrada + ~2304 de saída
    expect(usd).toBeCloseTo((1000 * 1.75 + 2048 * 2.5 + 2304 * 10) / 1_000_000, 5)
  })

  it('Seedream 5.5: fal por área + entradas; ModelArk pelo teto da tabela', () => {
    expect(falImageEstimateUsd('bytedance/seedream/v5.5/edit', { image_urls: ['a'] }, [{ width: 2048, height: 2048 }])).toBeCloseTo(0.0645)
    expect(arkSeedream55Usd(2)).toBeCloseTo(0.051)
  })

  it('sem tamanho da saída ou endpoint desconhecido: não inventa preço', () => {
    expect(falImageEstimateUsd('microsoft/mai-image-2.7/flash/edit', {}, [])).toBeNull()
    expect(falImageEstimateUsd('microsoft/mai-image-2.7/flash/edit', {}, [{ width: 0, height: 10 }])).toBeNull()
    expect(falImageEstimateUsd('outro/endpoint', {}, [{ width: 10, height: 10 }])).toBeNull()
  })
})
