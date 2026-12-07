import { describe, expect, it } from 'vitest'
import {
  TOUR_STEPS, buildTourSteps, navTarget, placeCard, stepCounter, unionBox,
  TOUR_GAP, TOUR_MARGIN,
} from '@/lib/onboarding/tour'
import { KB_ENTRIES } from '@/lib/nodi/knowledge/entries'
import { SIDEBAR_MODULES, isModuleEnabled } from '@/lib/nav/modules-config'

const all = { nodi: true, isEnabled: () => true }

describe('Como usar 3.0 — passos', () => {
  it('abre com os três tempos e fecha com a escolha do primeiro caminho', () => {
    const steps = buildTourSteps(all)
    expect(steps[0].kind).toBe('intro')
    expect(steps.at(-1)?.kind).toBe('start')
    expect(steps[0].targets).toEqual([])
    expect(steps.at(-1)?.targets).toEqual([])
  })

  it('cada "Perguntar ao Nodi" aponta para uma entrada da base, com o mesmo título', () => {
    const asks = TOUR_STEPS.flatMap(s => (s.nodi ? [s.nodi] : []))
    expect(asks.length).toBeGreaterThan(4)
    for (const ask of asks) {
      const entry = KB_ENTRIES.find(e => e.id === ask.kbId)
      expect(entry, ask.kbId).toBeDefined()
      expect(entry?.title).toBe(ask.title)
    }
  })

  it('os alvos da sidebar são módulos que existem no registro de navegação', () => {
    const known = new Set([...SIDEBAR_MODULES.map(m => m.id), 'historico', 'dashboard'].map(navTarget))
    for (const step of TOUR_STEPS) {
      for (const target of step.targets.filter(t => t.startsWith('nav-'))) {
        expect(known.has(target), target).toBe(true)
      }
      for (const id of step.requires ?? []) {
        expect(SIDEBAR_MODULES.some(m => m.id === id), id).toBe(true)
      }
    }
  })

  it('com a configuração de hoje, todos os passos entram', () => {
    expect(buildTourSteps({ nodi: true, isEnabled: isModuleEnabled }).map(s => s.id)).toEqual(TOUR_STEPS.map(s => s.id))
  })

  it('sem o Nodi, sai o passo do Nodi e o atalho de pergunta', () => {
    const steps = buildTourSteps({ nodi: false, isEnabled: () => true })
    expect(steps.some(s => s.id === 'nodi')).toBe(false)
    expect(steps.every(s => !s.nodi)).toBe(true)
  })

  it('módulo desligado tira o passo que fala dele', () => {
    const steps = buildTourSteps({ nodi: true, isEnabled: id => id !== 'blocos_3d' })
    expect(steps.some(s => s.id === 'apresentar')).toBe(false)
    expect(steps.some(s => s.id === 'renderizar')).toBe(true)
  })

  it('numera com dois dígitos', () => {
    expect(stepCounter(1, 9)).toBe('02 / 09')
  })
})

describe('Como usar 3.0 — posição da caixa', () => {
  const desktop = { width: 1440, height: 900 }
  const phone = { width: 390, height: 844 }
  const card = { width: 380, height: 300 }

  it('item da sidebar aberta: caixa à direita, seta no centro do item', () => {
    const spot = { top: 200, left: 0, width: 264, height: 34 }
    const layout = placeCard(spot, card, desktop)
    expect(layout.placement).toBe('right')
    expect(layout.left).toBe(264 + TOUR_GAP)
    expect(layout.top + (layout.arrow ?? 0)).toBe(217)
  })

  it('celular: sem espaço ao lado, vai para baixo do alvo', () => {
    const spot = { top: 200, left: 0, width: 264, height: 34 }
    const layout = placeCard(spot, { width: 358, height: 300 }, phone)
    expect(layout.placement).toBe('bottom')
    expect(layout.left).toBeGreaterThanOrEqual(TOUR_MARGIN)
    expect(layout.left + 358).toBeLessThanOrEqual(phone.width - TOUR_MARGIN)
  })

  it('celular com alvo no pé da tela (saldo, Nodi): caixa em cima', () => {
    const spot = { top: 770, left: 320, width: 54, height: 54 }
    expect(placeCard(spot, { width: 358, height: 300 }, phone).placement).toBe('top')
  })

  it('sem alvo: centro', () => {
    const layout = placeCard(null, card, desktop)
    expect(layout).toMatchObject({ placement: 'center', arrow: null })
    expect(layout.left).toBe((1440 - 380) / 2)
  })

  it('seta nunca passa do canto arredondado', () => {
    const spot = { top: 8, left: 0, width: 264, height: 34 }
    const layout = placeCard(spot, card, desktop)
    expect(layout.arrow).toBeGreaterThanOrEqual(22)
  })

  it('une vários itens num destaque e ignora o que não aparece', () => {
    expect(unionBox([
      { top: 100, left: 0, width: 264, height: 34 },
      { top: 134, left: 0, width: 264, height: 34 },
      { top: 0, left: 0, width: 0, height: 0 },
    ])).toEqual({ top: 100, left: 0, width: 264, height: 68 })
    expect(unionBox([])).toBeNull()
  })
})
