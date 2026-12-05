// Equipe 3.0 — regras puras do módulo (sem rede e sem banco):
//   • quem tem o módulo: do Pro em diante, pelo plano do DONO;
//   • consumo por mês no fuso de Brasília, projeção do saldo e o CSV do mês
//     (BOM para o Excel em português e fórmula no começo vira texto);
//   • estilos da equipe: só valores do catálogo do Renderizar 3.0;
//   • revisão: quem pode aprovar, pedir ajuste e cancelar.

import { describe, expect, it } from 'vitest'
import { getSeatLimit, hasMemberQuotas, hasTeamModule } from '@/lib/plans'
import {
  feedPeriodFrom, lastMonths, monthBounds, monthKeyBRT, monthLabel, projectDaysLeft, shareOf,
  summarizeUsage, toCsv, brtDateTime,
} from '@/lib/equipe/usage'
import {
  MAX_TEAM_STYLES, TEAM_STYLE_LIGHTS, matchesStyle, parseStyleInput, rowToStyle, styleSummary,
} from '@/lib/equipe/styles'
import { canActOnReview, cleanNote, noteRequired, statusAfter } from '@/lib/equipe/reviews'
import { isGenerationKind, isTeamTool, toolOfGeneration } from '@/lib/equipe/tools'
import { RENDER3_LIGHTS } from '@/lib/render3/prompt'

describe('módulo Equipe por plano', () => {
  it('existe do Pro em diante, com assentos diferentes', () => {
    for (const p of ['free', 'starter', 'essence', null, undefined, 'qualquer']) {
      expect(hasTeamModule(p)).toBe(false)
      expect(getSeatLimit(p)).toBe(1)
    }
    expect(hasTeamModule('pro')).toBe(true)
    expect(getSeatLimit('pro')).toBe(2)
    expect(hasTeamModule('studio')).toBe(true)
    expect(getSeatLimit('studio')).toBe(5)
  })

  it('cota por pessoa só no Studio', () => {
    expect(hasMemberQuotas('pro')).toBe(false)
    expect(hasMemberQuotas('studio')).toBe(true)
  })
})

describe('meses no fuso de Brasília', () => {
  it('a virada do mês acontece às 03:00 UTC', () => {
    expect(monthKeyBRT(new Date('2026-12-01T02:59:00Z'))).toBe('2026-11')
    expect(monthKeyBRT(new Date('2026-12-01T03:00:00Z'))).toBe('2026-12')
  })

  it('últimos meses atravessam o ano, do mais antigo ao mais novo', () => {
    expect(lastMonths(3, new Date('2026-01-15T12:00:00Z'))).toEqual(['2025-11', '2025-12', '2026-01'])
    expect(lastMonths(12, new Date('2026-12-05T12:00:00Z'))).toHaveLength(12)
  })

  it('limites do mês em UTC, fim exclusivo', () => {
    expect(monthBounds('2026-12')).toEqual({ from: '2026-12-01T03:00:00.000Z', to: '2027-01-01T03:00:00.000Z' })
  })

  it('rótulos em português', () => {
    expect(monthLabel('2026-03')).toBe('março de 2026')
    expect(monthLabel('2026-03', 'short')).toBe('mar')
  })

  it('"Este mês" no mural começa no dia 1 de Brasília', () => {
    expect(feedPeriodFrom('mes', new Date('2026-12-05T12:00:00Z'))).toBe('2026-12-01T03:00:00.000Z')
    expect(feedPeriodFrom('tudo')).toBeNull()
  })

  it('data e hora do CSV em Brasília', () => {
    expect(brtDateTime('2026-12-01T02:30:00Z')).toBe('30/11/2026 23:30')
  })
})

describe('consumo do escritório', () => {
  const months = ['2026-11', '2026-12']
  const rows = [
    { user_id: 'a', month: '2026-12', tool: 'renderizar', images: 3, nodes: 30 },
    { user_id: 'a', month: '2026-12', tool: 'ampliar', images: 1, nodes: 20 },
    { user_id: 'b', month: '2026-12', tool: 'ferramenta-nova', images: 2, nodes: 10 },
    { user_id: 'b', month: '2026-11', tool: 'editar', images: 4, nodes: 8 },
    { user_id: 'c', month: '2025-01', tool: 'renderizar', images: 9, nodes: 99 },
  ]

  it('resume por mês, ferramenta e pessoa; mês fora da janela fica de fora', () => {
    const [nov, dec] = summarizeUsage(rows, months)
    expect(nov).toMatchObject({ month: '2026-11', images: 4, nodes: 8 })
    expect(dec).toMatchObject({ month: '2026-12', images: 6, nodes: 60 })
    expect(dec.byTool.ampliar).toEqual({ images: 1, nodes: 20 })
    // Ferramenta desconhecida conta como Renderizar.
    expect(dec.byTool.renderizar).toEqual({ images: 5, nodes: 40 })
    expect(dec.byUser).toEqual({ a: { images: 4, nodes: 50 }, b: { images: 2, nodes: 10 } })
  })

  it('mês sem consumo aparece zerado', () => {
    const [only] = summarizeUsage([], ['2026-10'])
    expect(only.nodes).toBe(0)
    expect(only.byTool.editar).toEqual({ images: 0, nodes: 0 })
  })

  it('projeta quantos dias o saldo dura no ritmo do mês passado + este', () => {
    // 11/12: 30 dias de novembro + 11 de dezembro = 41 dias, 400 nodes → ~9,76/dia.
    expect(projectDaysLeft(1000, 300, 100, new Date('2026-12-11T15:00:00Z'))).toBe(102)
    expect(projectDaysLeft(0, 300, 100)).toBeNull()
    expect(projectDaysLeft(1000, 0, 0)).toBeNull()
  })

  it('barra relativa fica entre 0 e 1', () => {
    expect(shareOf(5, 10)).toBe(0.5)
    expect(shareOf(20, 10)).toBe(1)
    expect(shareOf(5, 0)).toBe(0)
  })
})

describe('CSV do mês', () => {
  it('abre com BOM, separa por ponto e vírgula e termina em CRLF', () => {
    const csv = toCsv([['Data', 'Nodes'], ['01/12/2026 10:00', 30]])
    expect(csv.charCodeAt(0)).toBe(0xfeff)
    expect(csv.slice(1)).toBe('Data;Nodes\r\n01/12/2026 10:00;30\r\n')
  })

  it('fórmula no começo vira texto e aspas/separadores são escapados', () => {
    const csv = toCsv([['=HYPERLINK("x")', '+1', '@soma', 'a;b', 'sala "B"', null]]).slice(1)
    expect(csv).toBe(`"'=HYPERLINK(""x"")";'+1;'@soma;"a;b";"sala ""B""";\r\n`)
  })
})

describe('estilos da equipe', () => {
  it('as luzes são as mesmas do Renderizar 3.0', () => {
    expect([...TEAM_STYLE_LIGHTS]).toEqual([...RENDER3_LIGHTS])
  })

  it('aceita um estilo válido e limpa o texto', () => {
    const r = parseStyleInput({ name: '  Entardecer   do escritório ', light: 'entardecer', fixtures: 'on', engine: 'rigel', sceneText: ' plantas  na varanda ', isDefault: true })
    expect(r).toEqual({ ok: true, value: { name: 'Entardecer do escritório', light: 'entardecer', fixtures: 'on', engine: 'rigel', sceneText: 'plantas na varanda', isDefault: true } })
  })

  it('motor vazio = padrão do app; campos ausentes = neutros', () => {
    const r = parseStyleInput({ name: 'Base', engine: '' })
    expect(r).toEqual({ ok: true, value: { name: 'Base', light: 'original', fixtures: 'preserve', engine: null, sceneText: '', isDefault: false } })
  })

  it('recusa nome vazio e valores fora do catálogo', () => {
    expect(parseStyleInput({ name: '   ' }).ok).toBe(false)
    expect(parseStyleInput({ name: 'x', light: 'meia-noite' }).ok).toBe(false)
    expect(parseStyleInput({ name: 'x', fixtures: 'piscando' }).ok).toBe(false)
    expect(parseStyleInput({ name: 'x', engine: 'vega' }).ok).toBe(false)
    expect(parseStyleInput(null).ok).toBe(false)
  })

  it('linha do banco com valor que saiu do catálogo volta ao neutro', () => {
    expect(rowToStyle({ id: 1, name: 'Velho', light: 'aurora', fixtures: 'x', engine: 'pulsar', scene_text: null, is_default: true }))
      .toEqual({ id: '1', name: 'Velho', light: 'original', fixtures: 'preserve', engine: null, sceneText: '', isDefault: true })
  })

  it('o painel avisa "ajustado" quando sai do estilo', () => {
    const s = { light: 'noite' as const, fixtures: 'on' as const, engine: null, sceneText: 'vaso' }
    const cur = { light: 'noite' as const, fixtures: 'on' as const, engine: 'rigel' as const, sceneText: ' vaso ' }
    expect(matchesStyle(s, cur, 'rigel')).toBe(true)
    expect(matchesStyle(s, { ...cur, engine: 'antares' }, 'rigel')).toBe(false)
    expect(matchesStyle(s, { ...cur, sceneText: '' }, 'rigel')).toBe(false)
  })

  it('resumo legível sem o texto de cena', () => {
    expect(styleSummary({ light: 'dia', fixtures: 'preserve', engine: null })).toBe('Dia · motor padrão')
    expect(styleSummary({ light: 'noite', fixtures: 'on', engine: null })).toBe('Noite · luminárias acesas · motor padrão')
  })

  it('limite de estilos por escritório', () => {
    expect(MAX_TEAM_STYLES).toBe(12)
  })
})

describe('revisão e aprovação', () => {
  const manager = { isManager: true, isAuthor: false }
  const author = { isManager: false, isAuthor: true }

  it('gestor aprova e pede ajuste; autor só cancela', () => {
    expect(canActOnReview('approve', manager, 'pending')).toBe(true)
    expect(canActOnReview('request_changes', manager, 'pending')).toBe(true)
    expect(canActOnReview('cancel', manager, 'pending')).toBe(false)
    expect(canActOnReview('approve', author, 'pending')).toBe(false)
    expect(canActOnReview('cancel', author, 'pending')).toBe(true)
  })

  it('rodada decidida não muda mais', () => {
    for (const s of ['approved', 'changes_requested', 'cancelled'] as const) {
      expect(canActOnReview('approve', manager, s)).toBe(false)
      expect(canActOnReview('cancel', author, s)).toBe(false)
    }
  })

  it('status depois de cada ação; pedir ajuste exige comentário', () => {
    expect(statusAfter('approve')).toBe('approved')
    expect(statusAfter('request_changes')).toBe('changes_requested')
    expect(statusAfter('cancel')).toBe('cancelled')
    expect(noteRequired('request_changes')).toBe(true)
    expect(noteRequired('approve')).toBe(false)
  })

  it('comentário: espaços colapsados, no máximo uma linha em branco, até 500', () => {
    expect(cleanNote('  troca   o piso \n\n\n\n e a luz  ')).toBe('troca o piso \n\n e a luz')
    expect(cleanNote('   ')).toBeNull()
    expect(cleanNote(42)).toBeNull()
    expect(cleanNote('x'.repeat(900))).toHaveLength(500)
  })
})

describe('ferramentas', () => {
  it('cada geração cai numa ferramenta', () => {
    expect(toolOfGeneration('edit')).toBe('editar')
    expect(toolOfGeneration('vista')).toBe('spaces')
    expect(toolOfGeneration('render', 'upscale')).toBe('ampliar')
    expect(toolOfGeneration('render', 'video')).toBe('animar')
    expect(toolOfGeneration('render', 'sala')).toBe('renderizar')
    expect(toolOfGeneration('render', null)).toBe('renderizar')
  })

  it('guardas de tipo', () => {
    expect(isTeamTool('animar')).toBe(true)
    expect(isTeamTool('vega')).toBe(false)
    expect(isGenerationKind('render')).toBe(true)
    expect(isGenerationKind('video')).toBe(false)
  })
})
