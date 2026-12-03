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
import { sanitizeModelFacts } from '@/lib/ai/model-facts'
import { buildRender3PluginCatalog, RENDER3_CATALOG_I18N_EN } from '@/lib/render3/plugin-catalog'

describe('catálogo do plugin (v11)', () => {
  it('motores na ordem do site, com preço do clique e nº de opções; nada de endpoint', () => {
    const c = buildRender3PluginCatalog()
    expect(c.engines.map(e => e.id)).toEqual([...RENDER3_ENGINE_ORDER])
    for (const e of c.engines) {
      expect(e.nodes).toBe(render3Nodes(e.id))
      expect(e.options).toBe(RENDER3_ENGINES[e.id].variants.length)
      expect(JSON.stringify(e)).not.toMatch(/fal|mai-|seedream|nano|banana/i)
    }
    expect(c.engines.find(e => e.id === 'rigel')?.options).toBe(2)
    expect(c.historyNames.mai27flash).toBe('Rigel 3.0')
    expect(Object.keys(c.historyNames)).toHaveLength(RENDER3_ENGINE_ORDER.length)
    expect(c.defaults.engine).toBe('rigel')
    expect(c.resolution).toBe('2k')
  })

  it('quatro luzes e três estados de luminária, com inglês para todos', () => {
    const c = buildRender3PluginCatalog()
    expect(c.lights.map(l => l.id)).toEqual(['original', 'dia', 'entardecer', 'noite'])
    expect(c.fixtures.map(f => f.id)).toEqual(['preserve', 'on', 'off'])
    for (const l of c.lights) expect(RENDER3_CATALOG_I18N_EN.lights[l.id]).toBeTruthy()
    for (const f of c.fixtures) expect(RENDER3_CATALOG_I18N_EN.fixtures[f.id]).toBeTruthy()
    expect(c.limits.maxSamples).toBe(4)
    expect(c.limits.sceneTextMax).toBe(500)
  })
})

describe('preço', () => {
  it('as partes de cada opção somam o total cobrado', () => {
    for (const e of RENDER3_ENGINE_ORDER) {
      const shares = render3Shares(e)
      expect(shares).toHaveLength(RENDER3_ENGINES[e].variants.length)
      expect(shares.reduce((a, b) => a + b, 0)).toBe(render3Nodes(e))
      for (const s of shares) expect(Number.isInteger(s) && s > 0).toBe(true)
    }
    expect(render3Shares('rigel')).toEqual([10, 10])
  })

  it('margem acima de 80% no Essence anual, de 5 em 5 nodes', () => {
    for (const q of Object.values(RENDER3_ENGINES)) {
      const usd = q.estUsdPerOption * q.variants.length + RENDER3_READ_USD
      expect(1 - usd / (q.nodes * RENDER3_USD_REVENUE_PER_NODE)).toBeGreaterThanOrEqual(0.8)
      expect(q.nodes % 5).toBe(0)
      // o mínimo: 5 nodes a menos já fura a régua
      expect(usd / (q.nodes - 5)).toBeGreaterThan(RENDER3_USD_PER_NODE_CAP)
    }
    expect(RENDER3_ENGINE_ORDER.map(render3Nodes)).toEqual([20, 15, 15, 30])
  })

  it('os quatro motores 3.0: nome de estrela, variantes do bench, nome no Histórico', () => {
    expect(RENDER3_ENGINE_ORDER.map(e => RENDER3_ENGINES[e].name)).toEqual(['Rigel 3.0', 'Antares 3.0', 'Altair 3.0', 'Sirius 3.0'])
    expect(RENDER3_ENGINES.rigel.variants).toEqual(['base', 'v2'])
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

  it('fatos do modelo (plugin) entram no prompt; o sol só com a luz Original', () => {
    const facts = sanitizeModelFacts({
      camera: { focalLengthMm: 24, fovDeg: 60, twoPoint: true, eyeHeightM: 1.6 },
      sun: { elevationDeg: 35, azimuthDeg: 270, localTime: '15:00' },
    })
    expect(facts).toBeDefined()
    for (const profile of ['orion', 'quasar', 'pulsar'] as const) {
      const original = buildRender3Prompt({ ...base, variant: 'base', profile, modelFacts: facts })
      expect(original).toContain('MODEL FACTS')
      expect(original).toContain('24mm lens')
      expect(original).toContain('1.6 m above the floor')
      expect(original).toContain('Sun: elevation 35°')

      const dusk = buildRender3Prompt({ ...base, light: 'entardecer', variant: 'base', profile, modelFacts: facts })
      expect(dusk).toContain('24mm lens')
      expect(dusk).not.toContain('Sun: elevation')
    }
    // Web app: sem fatos, prompt idêntico ao de antes.
    expect(buildRender3Prompt({ ...base, variant: 'base' })).not.toContain('MODEL FACTS')
    expect(buildRender3Prompt({ ...base, variant: 'base', modelFacts: sanitizeModelFacts({}) }))
      .toBe(buildRender3Prompt({ ...base, variant: 'base' }))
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
  })
})
