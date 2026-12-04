// Ampliar 3.0 — lógica pura (sem rede, sem custo).

import { afterEach, describe, expect, it } from 'vitest'
import { RENDER3_USD_PER_NODE_CAP, RENDER3_USD_REVENUE_PER_NODE } from '@/lib/render3/config'
import sharp from 'sharp'
import { UPSCALE3_ENGINES, UPSCALE3_NODES, chooseUpscale3Engine, upscale3Attempts, upscale3Format } from '@/lib/upscale3/config'
import { canUseUpscale3, upscale3FlagOn } from '@/lib/upscale3/access'
import { UPSCALE3_UPLOAD_RETRY_MS, encodeDelivery, isRetryableUpload, sizeFix, uploadWithRetry } from '@/lib/upscale3/engines'
import {
  UPSCALE3_MAX_INPUT_SIDE, UPSCALE3_MAX_OUTPUT_SIDE, availableFactors, defaultFactor, engineInput,
  engineMaxInputSide, fitsUpscale3, isUpscale3Factor, outputDims, reducedBeforeUpscale, resolutionTag,
  resultDims,
} from '@/lib/upscale3/scale'
import { upscaleEngineLabel } from '@/lib/history/generation-detail'
import { getUpscaleDisplayLabel } from '@/lib/renderLabels'

const render2k = { width: 2048, height: 1152 }
const margin = (usd: number) => 1 - usd / (UPSCALE3_NODES * RENDER3_USD_REVENUE_PER_NODE)

describe('preço', () => {
  it('10 nodes, 2× ou 4×, com margem acima de 80% e de 5 em 5', () => {
    expect(UPSCALE3_NODES).toBe(10)
    expect(UPSCALE3_NODES % 5).toBe(0)
    const bria = UPSCALE3_ENGINES.fiel.estUsd(outputDims(render2k, 4))
    expect(margin(bria)).toBeGreaterThanOrEqual(0.8)
    // o mínimo: 5 nodes a menos já fura a régua
    expect(bria / (UPSCALE3_NODES - 5)).toBeGreaterThan(RENDER3_USD_PER_NODE_CAP)
  })

  it('a planta só vai para o SeedVR2 enquanto ele cabe na margem', () => {
    // planta A3 escaneada pequena: SeedVR2
    expect(chooseUpscale3Engine('line-art', { width: 1600, height: 1131 }, 4)).toBe('traco')
    // 4× de planta quase quadrada de 2K = 67 MP: passaria da margem, segue no Bria
    expect(chooseUpscale3Engine('line-art', { width: 2048, height: 2048 }, 4)).toBe('fiel')
    // planta de 3000 px em 4×: reduzida a 2048×1365 antes, sai 8192×5460 (45 MP), cabe
    expect(chooseUpscale3Engine('line-art', { width: 3000, height: 2000 }, 4)).toBe('traco')
    // planta quadrada de 4096 px em 4×: reduzida a 2048², sai 67 MP, passaria: Bria
    expect(chooseUpscale3Engine('line-art', { width: 4096, height: 4096 }, 4)).toBe('fiel')
    // render, foto ou classificação falha: Bria
    expect(chooseUpscale3Engine('image', { width: 800, height: 600 }, 2)).toBe('fiel')

    // pior caso aceito pelo SeedVR2 continua acima de 80%, com ou sem redução
    for (const side of [1024, 1536, 1800, 2048, 2320, 3000, 4096]) {
      for (const ratio of [0.7, 1, 1.25]) {
        for (const f of [2, 4] as const) {
          const d = { width: side, height: Math.round(side * ratio) }
          if (!fitsUpscale3(d) || chooseUpscale3Engine('line-art', d, f) !== 'traco') continue
          expect(margin(UPSCALE3_ENGINES.traco.estUsd(resultDims(d, f)))).toBeGreaterThanOrEqual(0.8)
        }
      }
    }
  })

  it('se o SeedVR2 falhar, o Bria tenta; o Bria não tem reserva', () => {
    expect(upscale3Attempts('traco')).toEqual(['traco', 'fiel'])
    expect(upscale3Attempts('fiel')).toEqual(['fiel'])
  })

  it('parâmetros do Bria: desired_increase NÚMERO (string = 422) e PNG', () => {
    const p = UPSCALE3_ENGINES.fiel.params(4)
    expect(p.desired_increase).toBe(4)
    expect(p.output_type).toBe('png')
    expect(p.preserve_color).toBe(true)
  })
})

describe('teto de 8192 px', () => {
  it('as duas escalas até 4096 px de entrada; acima disso, nenhuma', () => {
    expect(UPSCALE3_MAX_OUTPUT_SIDE).toBe(8192)
    expect(UPSCALE3_MAX_INPUT_SIDE).toBe(4096)
    expect(engineMaxInputSide(4)).toBe(2048)
    expect(engineMaxInputSide(2)).toBe(4096)
    expect(availableFactors(render2k)).toEqual([2, 4])
    expect(availableFactors({ width: 2049, height: 1152 })).toEqual([2, 4])
    expect(availableFactors({ width: 1280, height: 4096 })).toEqual([2, 4])
    expect(availableFactors({ width: 4097, height: 2000 })).toEqual([])
  })

  it('render 2K horizontal: 2× = 4K e 4× = 8K, sem redução', () => {
    expect(reducedBeforeUpscale(render2k, 4)).toBe(false)
    expect(resultDims(render2k, 2)).toEqual({ width: 4096, height: 2304 })
    expect(resultDims(render2k, 4)).toEqual({ width: 8192, height: 4608 })
    expect(resolutionTag(resultDims(render2k, 2))).toBe('4K')
    expect(resolutionTag(resultDims(render2k, 4))).toBe('8K')
  })

  it('retrato do 3.0 no 4×: reduzido a 2048 px antes, sai 8K', () => {
    const antares = { width: 1856, height: 2320 }
    expect(reducedBeforeUpscale(antares, 2)).toBe(false)
    expect(resultDims(antares, 2)).toEqual({ width: 3712, height: 4640 })
    expect(resolutionTag(resultDims(antares, 2))).toBe('4K')
    expect(reducedBeforeUpscale(antares, 4)).toBe(true)
    expect(engineInput(antares, 4)).toEqual({ width: 1638, height: 2048 })
    expect(resultDims(antares, 4)).toEqual({ width: 6552, height: 8192 })
    expect(resolutionTag(resultDims(antares, 4))).toBe('8K')
    // horizontal largo também: o lado maior manda
    expect(engineInput({ width: 3500, height: 1969 }, 4)).toEqual({ width: 2048, height: 1152 })
  })

  it('nenhuma combinação aceita passa de 8192 px nem distorce a proporção', () => {
    for (let w = 64; w <= 4096; w += 157) {
      for (let h = 64; h <= 4096; h += 211) {
        for (const f of [2, 4] as const) {
          const out = resultDims({ width: w, height: h }, f)
          expect(Math.max(out.width, out.height)).toBeLessThanOrEqual(8192)
          const e = engineInput({ width: w, height: h }, f)
          // proporção mantida até o arredondamento de meio pixel
          const k = Math.max(e.width, e.height) / Math.max(w, h)
          expect(Math.abs(e.width - w * k)).toBeLessThanOrEqual(0.5)
          expect(Math.abs(e.height - h * k)).toBeLessThanOrEqual(0.5)
          expect(outputDims(e, f)).toEqual(out)
        }
      }
    }
  })

  it('rótulo pelo lado maior, nos limiares UHD', () => {
    expect(resolutionTag({ width: 3840, height: 2160 })).toBe('4K')
    expect(resolutionTag({ width: 2400, height: 3200 })).toBeNull()
    expect(resolutionTag({ width: 7680, height: 4320 })).toBe('8K')
    expect(resolutionTag({ width: 4800, height: 6400 })).toBe('4K')
  })

  it('escala marcada: 2× quando cabe; nenhuma quando a imagem já é grande demais', () => {
    expect(defaultFactor(null)).toBe(2)
    expect(defaultFactor(render2k)).toBe(2)
    expect(defaultFactor({ width: 5000, height: 3000 })).toBeNull()
  })

  it('só 2 e 4 passam pela validação', () => {
    expect([2, 4].every(isUpscale3Factor)).toBe(true)
    expect([1, 3, 8, '2', null].some(isUpscale3Factor)).toBe(false)
  })
})

describe('conferência do tamanho da saída', () => {
  it('exato passa direto; arredondamento do SeedVR2 estica; resto falha', () => {
    expect(sizeFix({ width: 4000, height: 2828 }, { width: 4000, height: 2828 })).toBeNull()
    expect(sizeFix({ width: 4000, height: 2832 }, { width: 4000, height: 2828 })).toBe('stretch')
    // o Recraft parava em 4096 px: isso não é arredondamento
    expect(sizeFix({ width: 4096, height: 2304 }, { width: 8192, height: 4608 })).toBe('reject')
  })
})

describe('formato da entrega', () => {
  // Imagem com textura (ruído), para o JPEG não ser trivial.
  const noisy = (w: number, h: number) => {
    const raw = Buffer.alloc(w * h * 3)
    for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761) >>> 24
    return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer()
  }

  it('foto, render e print em JPEG; desenho técnico em PNG', () => {
    expect(upscale3Format('image')).toBe('jpeg')
    expect(upscale3Format('line-art')).toBe('png')
  })

  // O ganho de tamanho foi medido nas saídas reais do smoke (doc); padrão
  // sintético não serve para isso.
  it('JPEG com cor cheia (4:4:4), no tamanho exato', async () => {
    const png = await noisy(320, 200)
    const jpg = await encodeDelivery(png, { width: 320, height: 200 }, false, 'jpeg')
    const meta = await sharp(jpg).metadata()
    expect(meta.format).toBe('jpeg')
    expect(meta.chromaSubsampling).toBe('4:4:4')
    expect([meta.width, meta.height]).toEqual([320, 200])
  })

  it('o ajuste do SeedVR2 estica e continua PNG', async () => {
    const png = await noisy(320, 208)
    const out = await encodeDelivery(png, { width: 320, height: 200 }, true, 'png')
    const meta = await sharp(out).metadata()
    expect(meta.format).toBe('png')
    expect([meta.width, meta.height]).toEqual([320, 200])
  })

  it('transparência vira branco no JPEG, não preto', async () => {
    const clear = await sharp({ create: { width: 16, height: 16, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer()
    const jpg = await encodeDelivery(clear, { width: 16, height: 16 }, false, 'jpeg')
    const { channels } = await sharp(jpg).stats()
    expect(channels[0].mean).toBeGreaterThan(250)
  })
})

describe('upload no fal', () => {
  const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status })
  // Upload falso: falha com os erros da fila e depois devolve a URL.
  const flaky = (errors: unknown[]) => {
    let calls = 0
    const upload = async () => {
      calls++
      const err = errors.shift()
      if (err) throw err
      return 'https://fal.media/ok.jpg'
    }
    return { upload, calls: () => calls }
  }

  it('3 tentativas no total', () => {
    expect(UPSCALE3_UPLOAD_RETRY_MS).toHaveLength(2)
  })

  it('o 502 passageiro do teste do dono é repetido e sobe na terceira', async () => {
    const f = flaky([httpError(502), httpError(502)])
    await expect(uploadWithRetry(f.upload, [0, 0])).resolves.toEqual({ url: 'https://fal.media/ok.jpg', tries: 3 })
    expect(f.calls()).toBe(3)
  })

  it('desiste depois da terceira falha e devolve o último erro', async () => {
    const f = flaky([httpError(502), httpError(503), httpError(500)])
    await expect(uploadWithRetry(f.upload, [0, 0])).rejects.toThrow('HTTP 500')
    expect(f.calls()).toBe(3)
  })

  it('erro de cliente não repete', async () => {
    const f = flaky([httpError(401)])
    await expect(uploadWithRetry(f.upload, [0, 0])).rejects.toThrow('HTTP 401')
    expect(f.calls()).toBe(1)
  })

  it('o que conta como passageiro', () => {
    for (const status of [500, 502, 503, 504, 408, 429]) expect(isRetryableUpload(httpError(status))).toBe(true)
    for (const status of [400, 401, 403, 404, 413]) expect(isRetryableUpload(httpError(status))).toBe(false)
    expect(isRetryableUpload(new TypeError('fetch failed'))).toBe(true)
  })
})

describe('Histórico', () => {
  it('mostra o nome do produto, não o do fornecedor', () => {
    expect(upscaleEngineLabel(`upscale:${UPSCALE3_ENGINES.fiel.styleKey}`)).toBe('Ampliar 3.0')
    expect(upscaleEngineLabel(`upscale:${UPSCALE3_ENGINES.traco.styleKey}`)).toBe('Ampliar 3.0 · desenho técnico')
    expect(getUpscaleDisplayLabel('upscale:ampliar3', '4x')).toContain('Ampliar 3.0')
  })
})

describe('acesso', () => {
  const prev = process.env.UPSCALE3_ENABLED
  afterEach(() => {
    if (prev === undefined) delete process.env.UPSCALE3_ENABLED
    else process.env.UPSCALE3_ENABLED = prev
  })

  // O banco nunca é consultado: desde 04/12 não há portão de equipe.
  const noDb = new Proxy({}, { get: () => { throw new Error('não devia consultar') } }) as never

  it('sem a flag ninguém entra', async () => {
    delete process.env.UPSCALE3_ENABLED
    expect(upscale3FlagOn()).toBe(false)
    expect(await canUseUpscale3(noDb, { id: 'u1', email: 'x@y.z' })).toBe(false)
  })

  it('flag com valor diferente de "1" não liga', async () => {
    process.env.UPSCALE3_ENABLED = 'true'
    expect(await canUseUpscale3(noDb, { id: 'u1', email: 'x@y.z' })).toBe(false)
  })

  it('com a flag, todo usuário logado entra, de fora da equipe também', async () => {
    process.env.UPSCALE3_ENABLED = '1'
    expect(await canUseUpscale3(noDb, { id: 'u1', email: 'cliente@exemplo.com' })).toBe(true)
    expect(await canUseUpscale3(noDb, { id: 'u2' })).toBe(true)
  })

  it('com a flag, sem usuário não entra', async () => {
    process.env.UPSCALE3_ENABLED = '1'
    expect(await canUseUpscale3(noDb, null)).toBe(false)
  })
})
