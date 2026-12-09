// Base de conhecimento do Nodi: matching determinístico + conteúdo dinâmico.
// Garante que perguntas recorrentes acham a entrada certa e que os números
// vêm das fontes de verdade (lib/engines, lib/plans, lib/extra-nodes) — não
// de texto digitado na base.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  KB_STRONG_SCORE,
  buildKbAnswer,
  getFaqIndex,
  getKbEntry,
  getSuggestions,
  matchKb,
  normalizeText,
} from '@/lib/nodi/knowledge'
import { ENGINES } from '@/lib/engines'
import { RENDER3_DEFAULT_ENGINE, RENDER3_ENGINES, RENDER3_ENGINE_ORDER } from '@/lib/render3/config'
import { UPSCALE3_NODES } from '@/lib/upscale3/config'
import { getEnabledModules } from '@/lib/nav/modules-config'
import { SELLABLE_PLANS } from '@/lib/plans'
import { EXTRA_NODE_PACKS } from '@/lib/extra-nodes'
import { EXTRA_NODES_VALIDITY_MONTHS } from '@/lib/billing/nodes'

describe('normalizeText', () => {
  it('remove acento, caixa e pontuação', () => {
    expect(normalizeText('Quánto CUSTA renderizar?!')).toBe('quanto custa renderizar')
  })
})

describe('matchKb', () => {
  const strongCases: [string, string][] = [
    ['quanto custa renderizar uma imagem?', 'custo-renderizar'],
    ['o que são nodes?', 'o-que-sao-nodes'],
    ['qual a diferença entre vega e pulsar?', 'engines-diferenca'],
    ['como falo com o suporte no whatsapp?', 'suporte-contato'],
    ['quais são os planos?', 'planos-precos'],
    ['onde encontro minhas gerações antigas?', 'historico-onde'],
    ['minha geração falhou, perdi os nodes?', 'geracao-falhou'],
    // formas reais de perguntar propósito (gap visto no teste do dono)
    ['pra que serve o finalizar?', 'finalizar-o-que'],
    ['para que serve o ampliar?', 'ampliar-o-que'],
    ['como funciona o animar?', 'animar-o-que'],
    ['o que faz o editar?', 'editar-como'],
    ['como funciona a edição?', 'editar-como'],
    ['quais ferramentas vocês oferecem?', 'ferramentas-overview'],
    // "Como usar" 3.0: o Nodi abre o passo a passo na própria tela
    ['como usar a spacenode?', 'tour-refazer'],
    ['quero rever o passo a passo', 'tour-refazer'],
  ]

  it.each(strongCases)('"%s" → %s com score forte', (question, expectedId) => {
    const matches = matchKb(question, null)
    expect(matches.length).toBeGreaterThan(0)
    expect(matches[0].entry.id).toBe(expectedId)
    expect(matches[0].score).toBeGreaterThanOrEqual(KB_STRONG_SCORE)
  })

  it('módulo atual dá boost na entrada do módulo', () => {
    // a MESMA pergunta muda de resposta conforme onde o usuário está:
    expect(matchKb('quanto custa?', 'animar')[0]?.entry.id).toBe('custo-video')
    expect(matchKb('quanto custa?', 'renderizar')[0]?.entry.id).toBe('custo-renderizar')
    expect(matchKb('quanto custa?', 'editar')[0]?.entry.id).toBe('custo-editar')
    // sem módulo, cai na explicação geral de nodes
    expect(matchKb('quanto custa?', null)[0]?.entry.id).toBe('o-que-sao-nodes')
  })

  it('pergunta sem relação não devolve nada', () => {
    expect(matchKb('qual a capital da frança', null)).toHaveLength(0)
  })
})

describe('conteúdo dinâmico (fonte de verdade)', () => {
  it('custo do Renderizar reflete lib/engines', () => {
    const entry = getKbEntry('custo-renderizar')!
    const { text } = buildKbAnswer(entry)
    expect(text).toContain(`2K = ${ENGINES.vega.nodes['2k']} nodes`)
    expect(text).toContain(`4K = ${ENGINES.vega.nodes['4k']} nodes`)
    expect(text).toContain('Pulsar')
    expect(text).not.toContain('Spaces')
  })

  it('responde corretamente a perguntas sobre Spaces e Vistas descontinuados', () => {
    const match = matchKb('Spaces e Vistas ainda estão disponíveis?', null)[0]
    expect(match?.entry.id).toBe('spaces-dna')
    const { text } = buildKbAnswer(match.entry)
    expect(text).toContain('descontinuados')
    expect(text).toContain('Renderizar')
    expect(getFaqIndex().map(entry => entry.id)).not.toContain('spaces-dna')
  })

  it('planos refletem a vitrine (SELLABLE_PLANS, sem Office)', () => {
    const entry = getKbEntry('planos-precos')!
    const { text } = buildKbAnswer(entry)
    for (const plan of SELLABLE_PLANS) {
      expect(text).toContain(plan.name)
      expect(text).toContain(String(plan.monthlyPrice))
    }
    // Office é legado: nada de preço/nodes na lista, só a nota de aposentadoria
    expect(text).not.toContain('699')
    expect(text).not.toContain('8.000 nodes')
    expect(text).toContain('Office foi aposentado')
    // regra de marca: não citar a quantidade de nodes de cortesia (não importável)
    expect(text).not.toMatch(/\b80 nodes\b/)
  })

  it('nodes extras refletem lib/extra-nodes', () => {
    const entry = getKbEntry('nodes-extras')!
    const { text } = buildKbAnswer(entry)
    for (const pack of EXTRA_NODE_PACKS) {
      expect(text).toContain(String(pack.price))
    }
    // regra de dezembro/2026: 12 meses para os novos, sem validade para os
    // comprados antes — a base fala os dois, e nunca "não expiram nunca"
    expect(text).toContain(`valem ${EXTRA_NODES_VALIDITY_MONTHS} meses`)
    expect(text).toContain('seguem sem validade')
    expect(text).not.toMatch(/não expiram/)
    // pergunta com o nome antigo continua achando a entrada nova
    expect(matchKb('o que são lumens?', null)[0]?.entry.id).toBe('nodes-extras')
  })

  it('toda entrada constrói resposta não vazia com ações válidas', () => {
    for (const faq of getFaqIndex()) {
      const entry = getKbEntry(faq.id)!
      const { text, actions } = buildKbAnswer(entry)
      expect(text.length).toBeGreaterThan(40)
      for (const a of actions) {
        expect(a.label.length).toBeGreaterThan(0)
        if (a.type === 'navigate') expect(a.href).toMatch(/^\//)
      }
    }
  })
})

describe('getSuggestions', () => {
  it('sugere entradas do módulo atual primeiro', () => {
    const ids = getSuggestions('renderizar', 3).map(s => s.id)
    expect(ids).toContain('custo-renderizar')
  })

  it('sem módulo, cai nas genéricas', () => {
    const out = getSuggestions(null, 3)
    expect(out.length).toBeGreaterThan(0)
  })
})

describe('Como usar 3.0 pelo Nodi', () => {
  it('a resposta sobre o passo a passo abre o tour sem navegar', () => {
    const { text, actions } = buildKbAnswer(getKbEntry('tour-refazer')!)
    expect(text).toContain('Como usar')
    expect(actions).toEqual([{ type: 'start-tour', label: 'Abrir o Como usar' }])
  })
})

describe('Renderizar 3.0 como padrão (RENDER3_ENABLED=1)', () => {
  const answer = (id: string) => buildKbAnswer(getKbEntry(id)!).text
  beforeEach(() => { process.env.RENDER3_ENABLED = '1' })
  afterEach(() => { delete process.env.RENDER3_ENABLED })

  it('custo: os quatro motores 3.0 com o preço da tabela, e o clássico como link', () => {
    const text = answer('custo-renderizar')
    for (const id of RENDER3_ENGINE_ORDER) expect(text).toContain(`${RENDER3_ENGINES[id].name}: ${RENDER3_ENGINES[id].nodes} nodes`)
    expect(text).toContain(`${RENDER3_ENGINES[RENDER3_DEFAULT_ENGINE].name}: ${RENDER3_ENGINES[RENDER3_DEFAULT_ENGINE].nodes} nodes (o padrão da tela)`)
    expect(text).toContain('Ler o print não gasta nodes')
    expect(text).toContain('Motores clássicos')
    expect(text).toContain(`2K = ${ENGINES.vega.nodes['2k']} nodes`)
  })

  it('motores: só nome e preço, sem direcionar a escolha', () => {
    const text = answer('engines-diferenca')
    for (const id of RENDER3_ENGINE_ORDER) expect(text).toContain(RENDER3_ENGINES[id].name)
    expect(text).toContain('o Quasar clássico')
    expect(text).not.toMatch(/na dúvida|melhor para|para entrega final|iterar rápido/i)
  })

  it('resolução: 3.0 sai em 2K; 4K nos motores que geram nativo, pelo Ampliar ou pelo clássico', () => {
    const text = answer('resolucao-qual')
    expect(text).toContain('todos os motores entregam em 2K')
    for (const id of RENDER3_ENGINE_ORDER) {
      const e = RENDER3_ENGINES[id]
      if (e.uhd) expect(text).toContain(`${e.name} (${e.uhd.nodes} nodes)`)
      else expect(text).not.toContain(`${e.name} (`)
    }
    expect(text).toContain('Qualidade de saída')
    expect(text).toContain('Ampliar')
    expect(text).toContain('Vega e Pulsar')
  })

  it('custo: o preço em 4K aparece só nos motores que têm 4K', () => {
    const text = answer('custo-renderizar')
    for (const id of RENDER3_ENGINE_ORDER) {
      const e = RENDER3_ENGINES[id]
      const line = text.split('\n').find(l => l.startsWith(`• ${e.name}:`)) ?? ''
      if (e.uhd) expect(line).toContain(`em 4K, ${e.uhd.nodes} nodes`)
      else expect(line).not.toContain('4K')
    }
  })

  it('como renderizar: a leitura do print, luz e amostras', () => {
    const text = answer('renderizar-como')
    expect(text).toContain('lê o print')
    expect(text).toContain('amostra')
    expect(text).not.toContain('direção criativa')
  })

  it('as perguntas pelos nomes novos acham as respostas certas', () => {
    expect(matchKb('qual a diferença entre rigel e sirius?', 'renderizar')[0]?.entry.id).toBe('engines-diferenca')
    expect(matchKb('qual o melhor motor?', 'renderizar')[0]?.entry.id).toBe('engines-diferenca')
    expect(matchKb('quanto custa o rigel?', 'renderizar')[0]?.entry.id).toBe('custo-renderizar')
  })
})

describe('Renderizar 3.0 desligado: respostas do clássico', () => {
  it('custo e motores falam só do clássico', () => {
    delete process.env.RENDER3_ENABLED
    expect(buildKbAnswer(getKbEntry('custo-renderizar')!).text).not.toContain('3.0')
    expect(buildKbAnswer(getKbEntry('engines-diferenca')!).text).not.toContain('3.0')
    expect(buildKbAnswer(getKbEntry('renderizar-como')!).text).toContain('direção criativa')
  })
})

describe('visão geral do atelier', () => {
  const overview = () => buildKbAnswer(getKbEntry('ferramentas-overview')!).text
  afterEach(() => { delete process.env.NEXT_PUBLIC_EDIT_V4 })

  it('lista exatamente os módulos habilitados (a mesma fonte da sidebar)', () => {
    const text = overview()
    for (const m of getEnabledModules()) expect(text).toContain(m.label)
    expect(text).toContain('Blocos 3D (beta, da foto de um objeto')
    expect(text).not.toContain('Finalizar')
    expect(text).not.toContain('Spaces')
  })

  it('com o Editar unificado, a pós-produção aparece dentro do Editar', () => {
    process.env.NEXT_PUBLIC_EDIT_V4 = '1'
    expect(overview()).toContain('pós-produção na mesma tela')
    const finalizar = buildKbAnswer(getKbEntry('finalizar-o-que')!)
    expect(finalizar.text).toContain('incorporado ao Editar')
    expect(finalizar.actions).toEqual([{ type: 'navigate', label: 'Abrir o Editar', href: '/app/editar' }])
  })
})

describe('Ampliar 3.0 (UPSCALE3_ENABLED=1)', () => {
  const answer = (id: string) => buildKbAnswer(getKbEntry(id)!).text
  beforeEach(() => { process.env.UPSCALE3_ENABLED = '1' })
  afterEach(() => { delete process.env.UPSCALE3_ENABLED })

  it('para que serve: 2× ou 4×, até 8K, planta em PNG e o clássico pelo link', () => {
    const text = answer('ampliar-o-que')
    expect(text).toContain('2× ou 4×')
    expect(text).toContain('8K')
    expect(text).toContain('PNG')
    expect(text).toContain('Ampliar clássico')
    expect(text).not.toContain('8×')
  })

  it('custo: preço único da tabela do Ampliar 3.0', () => {
    const text = answer('custo-ampliar')
    expect(text).toContain(`${UPSCALE3_NODES} nodes por imagem`)
    expect(text).toContain('os nodes voltam')
  })

  it('desligado, volta às respostas do Ampliar clássico', () => {
    delete process.env.UPSCALE3_ENABLED
    expect(answer('ampliar-o-que')).toContain('8×')
    expect(answer('custo-ampliar')).toContain('Depende do modo')
  })
})
