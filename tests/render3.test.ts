// Renderizar 3.0 — lógica pura (sem rede, sem custo).

import { describe, expect, it } from 'vitest'
import {
  isRender3EngineId, nodesForUsd, RENDER3_ENGINE_ORDER, RENDER3_ENGINES, RENDER3_READ_USD,
  RENDER3_USD_PER_NODE_CAP, RENDER3_USD_REVENUE_PER_NODE, render3Nodes, render3Shares,
} from '@/lib/render3/config'
import { ENGINES } from '@/lib/engines'
import { engineDisplayLabel } from '@/lib/history/generation-detail'
import { buildRender3Prompt, colourLock, lightingValue, PROMPT_V2, PROMPT_V2_EXTERIOR, type PaletteColor } from '@/lib/render3/prompt'
import { parseRender3Reading } from '@/lib/render3/read'

describe('preço', () => {
  it('as partes de cada opção somam o total cobrado', () => {
    for (const e of RENDER3_ENGINE_ORDER) {
      const shares = render3Shares(e)
      expect(shares).toHaveLength(RENDER3_ENGINES[e].variants.length)
      expect(shares.reduce((a, b) => a + b, 0)).toBe(render3Nodes(e))
      for (const s of shares) expect(Number.isInteger(s) && s > 0).toBe(true)
    }
    expect(render3Shares('rigel')).toEqual([10])
  })

  it('margem acima de 80% no Essence anual, de 5 em 5 nodes', () => {
    for (const q of Object.values(RENDER3_ENGINES)) {
      const usd = q.estUsdPerOption * q.variants.length + RENDER3_READ_USD
      expect(1 - usd / (q.nodes * RENDER3_USD_REVENUE_PER_NODE)).toBeGreaterThanOrEqual(0.8)
      expect(q.nodes % 5).toBe(0)
      // o mínimo: 5 nodes a menos já fura a régua
      expect(usd / (q.nodes - 5)).toBeGreaterThan(RENDER3_USD_PER_NODE_CAP)
    }
    expect(RENDER3_ENGINE_ORDER.map(render3Nodes)).toEqual([10, 15, 15, 30])
  })

  it('os quatro motores 3.0: nome de estrela, variantes do bench, nome no Histórico', () => {
    expect(RENDER3_ENGINE_ORDER.map(e => RENDER3_ENGINES[e].name)).toEqual(['Rigel 3.0', 'Antares 3.0', 'Quasar 3.0', 'Sirius 3.0'])
    expect(RENDER3_ENGINES.rigel.variants).toEqual(['v2'])
    expect(RENDER3_ENGINES.antares.variants).toEqual(['base'])
    expect(RENDER3_ENGINES.altair.variants).toEqual(['base'])
    for (const e of Object.values(RENDER3_ENGINES)) expect(engineDisplayLabel(e.dbEngine)).toBe(e.name)
    expect(isRender3EngineId('padrao')).toBe(false)
    expect(isRender3EngineId('toString')).toBe(false)
  })

  it('motores clássicos a 80%, de 5 em 5', () => {
    expect(ENGINES.vega.nodes).toEqual({ '2k': 30, '4k': 60 })
    expect(ENGINES.pulsar.nodes).toEqual({ hd: 15, '2k': 25, '4k': 35 })
    expect(ENGINES.quasar.nodes).toEqual({ '2k': 20 })
    const worst = { vega: { '2k': 0.15, '4k': 0.30 }, pulsar: { hd: 0.067, '2k': 0.12, '4k': 0.168 }, quasar: { '2k': 0.092 } } as const
    for (const [id, costs] of Object.entries(worst)) {
      for (const [res, usd] of Object.entries(costs)) {
        const nodes = (ENGINES as Record<string, { nodes: Record<string, number> }>)[id].nodes[res]
        expect(nodes % 5).toBe(0)
        expect(1 - usd / (nodes * RENDER3_USD_REVENUE_PER_NODE)).toBeGreaterThanOrEqual(0.8)
      }
    }
  })

  it('arredonda para cima de 5 em 5 (exemplos do dono)', () => {
    expect(nodesForUsd(26.5 * RENDER3_USD_PER_NODE_CAP)).toBe(30)
    expect(nodesForUsd(23 * RENDER3_USD_PER_NODE_CAP)).toBe(25)
  })
})

describe('prompt', () => {
  const base = { projectType: 'interior' as const, light: 'original' as const, fixtures: 'preserve' as const, samples: [] }

  it('base não traz a v2; v2 acrescenta o bloco sem arestas', () => {
    expect(buildRender3Prompt({ ...base, variant: 'base' })).not.toContain('NO LINE ART')
    expect(buildRender3Prompt({ ...base, variant: 'v2' })).toContain('NO LINE ART')
  })

  it('exterior usa a v2 de fachada, sem janelas nem cômodo', () => {
    const p = buildRender3Prompt({ ...base, projectType: 'exterior', variant: 'v2' })
    expect(p).toContain(PROMPT_V2_EXTERIOR.split('\n')[1])
    expect(p).not.toContain(PROMPT_V2.split('\n')[1])
    expect(p).not.toMatch(/coming only from the windows|curtains, tiles and joinery/)
  })

  it('à noite a v2 não impõe luz do dia', () => {
    const p = buildRender3Prompt({ ...base, light: 'noite', fixtures: 'on', variant: 'v2' })
    expect(p).toContain('NO LINE ART')
    expect(p).not.toContain(PROMPT_V2.split('\n').find(l => l.startsWith('LIGHT:'))!)
    expect(p).toContain(lightingValue('noite', 'interior'))
  })

  it('amostra entra no topo como prioridade, com trava de cor, e fecha com a checagem', () => {
    const palette: PaletteColor[] = [{ hex: '#203028', name: 'very dark greyish green', share: 0.6 }]
    const p = buildRender3Prompt({ ...base, variant: 'base', samples: [{ surface: 'the floor', where: 'bottom of image 1', palette }] })
    expect(p.startsWith('PRIORITY — MATERIAL REPLACEMENT')).toBe(true)
    expect(p).toContain('Replace the floor (bottom of image 1) with the material shown in image 2.')
    expect(p).toContain('COLOUR LOCK for the floor')
    expect(p.trimEnd().endsWith('not lighter, not whiter.')).toBe(true)
  })

  it('trava de cor avisa sobre tons escuros só quando há tom escuro', () => {
    expect(colourLock(2, 'the wall', [{ hex: '#c0603a', name: 'mid orange / terracotta', share: 1 }])).not.toContain('dark tones')
    expect(colourLock(2, 'the floor', [{ hex: '#101010', name: 'very dark grey', share: 1 }])).toContain('dark tones')
  })
})

describe('leitura', () => {
  it('valida, limpa e deduplica a saída do modelo', () => {
    const r = parseRender3Reading(JSON.stringify({
      projectType: 'exterior',
      surfaces: [
        { nome: ' Piso ', material: 'cimento', surface: 'the floor', where: 'bottom' },
        { nome: 'piso', material: 'repetido', surface: 'the floor', where: '' },
        { nome: '', surface: 'sem nome' },
        { nome: 'Parede', material: 7, surface: 'the wall', where: 'left' },
      ],
    }))
    expect(r.projectType).toBe('exterior')
    expect(r.surfaces.map(s => s.nome)).toEqual(['Piso', 'Parede'])
    expect(r.surfaces[1].material).toBe('')
  })

  it('tipo desconhecido vira interior; JSON quebrado lança', () => {
    expect(parseRender3Reading('{"projectType":"x"}')).toEqual({ projectType: 'interior', surfaces: [] })
    expect(() => parseRender3Reading('nope')).toThrow()
    // O Flash às vezes cerca o JSON com ```json.
    expect(parseRender3Reading('```json\n{"projectType":"exterior","surfaces":[]}\n```').projectType).toBe('exterior')
  })
})

describe('luminárias no prompt do 3.0', () => {
  it('acesas vai no topo com prioridade e na checagem final, em todo perfil', () => {
    for (const profile of ['orion', 'quasar', 'pulsar'] as const) {
      const p = buildRender3Prompt({ projectType: 'interior', light: 'original', fixtures: 'on', variant: 'base', samples: [], profile })
      expect(p.startsWith('PRIORITY — ARTIFICIAL LIGHTS ON')).toBe(true)
      expect(p.trimEnd().endsWith('visibly switched on and glowing.')).toBe(true)
    }
  })
  it('apagadas também ganha prioridade; manter original não muda nada', () => {
    const off = buildRender3Prompt({ projectType: 'interior', light: 'noite', fixtures: 'off', variant: 'base', samples: [] })
    expect(off.startsWith('PRIORITY — ARTIFICIAL LIGHTS OFF')).toBe(true)
    const keep = buildRender3Prompt({ projectType: 'interior', light: 'original', fixtures: 'preserve', variant: 'base', samples: [] })
    expect(keep).not.toContain('PRIORITY — ARTIFICIAL LIGHTS')
  })
})
