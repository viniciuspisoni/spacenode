// Planta Humanizada 3.0 — preço e prompt (lógica pura, sem rede).

import { describe, expect, it } from 'vitest'
import {
  PLANTA3_ENGINES, PLANTA3_ENGINE_ORDER, PLANTA3_PRICED_ATTEMPTS, planta3AttemptUsd, planta3Margin,
  planta3Nodes, planta3WorstCaseUsd, isPlanta3EngineId,
} from '@/lib/planta3/config'
import { RENDER3_ENGINES, RENDER3_USD_PER_NODE_CAP } from '@/lib/render3/config'
import { ENGINES } from '@/lib/engines'
import { buildPlanta3Prompt, PLANTA3_CIRCULATION, PLANTA3_GEOMETRY_LOCK } from '@/lib/planta3/prompt'
import { HUMANIZED_PLAN_DEFAULT_OPTIONS, type HumanizedPlanOptions } from '@/lib/apresentar/config'

describe('preço do 3.0', () => {
  it('80% de margem no Essence anual no PIOR caso do clique, de 5 em 5', () => {
    for (const e of PLANTA3_ENGINE_ORDER) {
      const nodes = planta3Nodes(e)
      const worst = planta3WorstCaseUsd(e)
      expect(nodes % 5).toBe(0)
      expect(planta3Margin(nodes, worst)).toBeGreaterThanOrEqual(0.8)
      // é o mínimo: 5 nodes a menos já fura a régua
      expect(worst / (nodes - 5)).toBeGreaterThan(RENDER3_USD_PER_NODE_CAP)
    }
    expect(PLANTA3_ENGINE_ORDER.map(planta3Nodes)).toEqual([60, 25, 25])
  })

  it('o pior caso inclui o retry do portão (e a imagem extra do mapa de bordas)', () => {
    expect(PLANTA3_PRICED_ATTEMPTS).toBe(2)
    expect(planta3WorstCaseUsd('seedream55')).toBeCloseTo(0.0525 + 0.0645, 6)
    expect(planta3WorstCaseUsd('vega')).toBeCloseTo(0.30, 6)
    expect(planta3AttemptUsd('nb21', 1, 'gcp')).toBeCloseTo(0.0504, 6)
    // provider sem preço conferido cai no fal, nunca em zero
    expect(planta3AttemptUsd('seedream55', 1, 'ark')).toBeCloseTo(0.0525, 6)
  })

  it('reaproveita os adaptadores do Renderizar 3.0 e o Vega clássico como controle', () => {
    expect(PLANTA3_ENGINES.nb21.falEndpoint).toBe(RENDER3_ENGINES.altair.falEndpoint)
    expect(PLANTA3_ENGINES.nb21.params).toBe(RENDER3_ENGINES.altair.params)
    expect(PLANTA3_ENGINES.seedream55.falEndpoint).toBe(RENDER3_ENGINES.antares.falEndpoint)
    expect(PLANTA3_ENGINES.seedream55.params).toBe(RENDER3_ENGINES.antares.params)
    expect(PLANTA3_ENGINES.vega.falEndpoint).toBe(ENGINES.vega.falEndpoint)
    expect(PLANTA3_ENGINES.vega.role).toBe('controle')
    // mesma resolução e formato nos três
    expect(PLANTA3_ENGINES.vega.params).toMatchObject({ resolution: '2K', output_format: 'png' })
    expect(PLANTA3_ENGINES.nb21.params).toMatchObject({ resolution: '2K', output_format: 'png' })
    expect(PLANTA3_ENGINES.seedream55.params).toMatchObject({ image_size: 'auto_2K', output_format: 'png' })
  })

  it('só aceita motores do catálogo', () => {
    expect(isPlanta3EngineId('nb21')).toBe(true)
    expect(isPlanta3EngineId('quasar')).toBe(false)
    expect(isPlanta3EngineId('toString')).toBe(false)
  })
})

describe('prompt do 3.0', () => {
  const base = {
    projectType: 'apartamento' as const, style: 'imobiliario_premium' as const, level: 'equilibrado' as const,
    options: HUMANIZED_PLAN_DEFAULT_OPTIONS, additionalInstructions: null,
  }

  it('trava geometria e circulação: paredes, portas com sentido de abertura, janelas, escadas, proporção', () => {
    const p = buildPlanta3Prompt(base)
    expect(p).toContain(PLANTA3_GEOMETRY_LOCK)
    expect(p).toContain(PLANTA3_CIRCULATION)
    for (const w of ['WALLS', 'DOORS', 'swing', 'WINDOWS', 'STAIRS', 'PROPORTIONS', 'ROOMS', 'corridors']) expect(p).toContain(w)
    expect(p.trimEnd().split('\n').pop()).toMatch(/^FINAL CHECK/)
  })

  it('opção desligada vira proibição explícita (antes ela só sumia do prompt)', () => {
    const off: HumanizedPlanOptions = { ...HUMANIZED_PLAN_DEFAULT_OPTIONS, addFurniture: false, addVegetation: false, addRoomLabels: false }
    const p = buildPlanta3Prompt({ ...base, options: off })
    expect(p).toContain('add NO furniture')
    expect(p).toContain('add NO plants')
    expect(p).toContain('add NO new text')
    expect(p).toContain('MATERIALS: apply a floor finish per room')
    const on = buildPlanta3Prompt(base)
    expect(on).not.toContain('add NO furniture')
    expect(on).toContain('FURNITURE: furnish every room')
  })

  it('instrução do usuário nunca passa por cima da trava', () => {
    const p = buildPlanta3Prompt({ ...base, additionalInstructions: '  piso de taco na sala  ' })
    expect(p).toContain('never override the geometry lock or the circulation):\npiso de taco na sala')
  })

  it('retry: escalada e mapa de bordas como imagem 2', () => {
    const p1 = buildPlanta3Prompt(base, { attempt: 1 })
    const p2 = buildPlanta3Prompt(base, { attempt: 2, edgeMapImageIndex: 2 })
    expect(p1).not.toContain('ABSOLUTE STRUCTURAL PRIORITY')
    expect(p2).toContain('ABSOLUTE STRUCTURAL PRIORITY')
    expect(p2).toContain('STRUCTURAL CONSTRAINT MAP: image #2')
  })
})
