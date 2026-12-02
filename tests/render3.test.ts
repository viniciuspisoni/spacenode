// Renderizar 3.0 — lógica pura (sem rede, sem custo).

import { describe, expect, it } from 'vitest'
import {
  nodesForUsd, RENDER3_QUALITIES, RENDER3_READ_USD, RENDER3_USD_PER_NODE_CAP,
  RENDER3_USD_REVENUE_PER_NODE, render3Nodes, render3Shares,
} from '@/lib/render3/config'
import { buildRender3Prompt, colourLock, lightingValue, PROMPT_V2, PROMPT_V2_EXTERIOR, type PaletteColor } from '@/lib/render3/prompt'
import { parseRender3Reading } from '@/lib/render3/read'

describe('preço', () => {
  it('as partes de cada opção somam o total cobrado', () => {
    for (const q of ['padrao', 'maxima'] as const) {
      const shares = render3Shares(q)
      expect(shares).toHaveLength(RENDER3_QUALITIES[q].options)
      expect(shares.reduce((a, b) => a + b, 0)).toBe(render3Nodes(q))
      for (const s of shares) expect(Number.isInteger(s) && s > 0).toBe(true)
    }
    expect(render3Shares('padrao')).toEqual([10, 10])
  })

  it('margem acima de 80% no Essence anual, de 5 em 5 nodes', () => {
    for (const q of Object.values(RENDER3_QUALITIES)) {
      const usd = q.estUsdPerOption * q.options + RENDER3_READ_USD
      expect(1 - usd / (q.nodes * RENDER3_USD_REVENUE_PER_NODE)).toBeGreaterThanOrEqual(0.8)
      expect(q.nodes % 5).toBe(0)
      // o mínimo: 5 nodes a menos já fura a régua
      expect(usd / (q.nodes - 5)).toBeGreaterThan(RENDER3_USD_PER_NODE_CAP)
    }
    expect(render3Nodes('padrao')).toBe(20)
    expect(render3Nodes('maxima')).toBe(30)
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
  })
})
