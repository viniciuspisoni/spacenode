// Ampliar 3.0 — lógica pura (sem rede, sem custo).

import { afterEach, describe, expect, it } from 'vitest'
import { RENDER3_USD_PER_NODE_CAP, RENDER3_USD_REVENUE_PER_NODE } from '@/lib/render3/config'
import { UPSCALE3_ENGINES, UPSCALE3_NODES, chooseUpscale3Engine, upscale3Attempts } from '@/lib/upscale3/config'
import { canUseUpscale3, upscale3FlagOn } from '@/lib/upscale3/access'
import { sizeFix } from '@/lib/upscale3/engines'
import {
  UPSCALE3_MAX_OUTPUT_SIDE, availableFactors, defaultFactor, fitsFactor, isUpscale3Factor,
  maxInputSideFor, outputDims,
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
    // render, foto ou classificação falha: Bria
    expect(chooseUpscale3Engine('image', { width: 800, height: 600 }, 2)).toBe('fiel')

    // pior caso aceito pelo SeedVR2 continua acima de 80%
    for (const side of [1024, 1536, 1800, 2048]) {
      for (const f of [2, 4] as const) {
        const d = { width: side, height: Math.round(side * 0.7) }
        if (!fitsFactor(d, f) || chooseUpscale3Engine('line-art', d, f) !== 'traco') continue
        expect(margin(UPSCALE3_ENGINES.traco.estUsd(outputDims(d, f)))).toBeGreaterThanOrEqual(0.8)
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
  it('4× até 2048 px de entrada; 2× até 4096 px', () => {
    expect(UPSCALE3_MAX_OUTPUT_SIDE).toBe(8192)
    expect(maxInputSideFor(4)).toBe(2048)
    expect(maxInputSideFor(2)).toBe(4096)
    expect(availableFactors(render2k)).toEqual([2, 4])
    expect(availableFactors({ width: 2049, height: 1152 })).toEqual([2])
    expect(availableFactors({ width: 1280, height: 4096 })).toEqual([2])
    expect(availableFactors({ width: 4097, height: 2000 })).toEqual([])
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

  it('sem a flag ninguém entra, nem a equipe (e o banco nem é consultado)', async () => {
    delete process.env.UPSCALE3_ENABLED
    expect(upscale3FlagOn()).toBe(false)
    const admin = new Proxy({}, { get: () => { throw new Error('não devia consultar') } })
    expect(await canUseUpscale3(admin as never, { id: 'u1', email: 'x@y.z' })).toBe(false)
  })

  it('com a flag, sem usuário não entra', async () => {
    process.env.UPSCALE3_ENABLED = '1'
    expect(await canUseUpscale3({} as never, null)).toBe(false)
  })
})
