// Filtros, período e rótulos do Histórico (lib/history/*, app/app/history/dates).
// Os testes de período não dependem do fuso da máquina: comparam com
// new Date(ano, mês, dia), que é o mesmo fuso local que o código usa.

import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FILTERS, filtersToParams, isIsoInstant, monthGrid, parseFilters,
  periodBounds, periodLabel, rollupDays, sanitizeSearch, samePeriod, zonedDayKeyFormatter,
} from '@/lib/history/filters'
import { renderCardLabels } from '@/lib/history/card-labels'
import { downloadFilename, downloadHref, fileExtension } from '@/lib/history/download'
import type { RenderItem } from '@/lib/history/list-types'
import { cardDate, monthKeyOf } from '@/app/app/history/dates'

const local = (y: number, m: number, d: number) => new Date(y, m - 1, d).toISOString()

describe('periodBounds', () => {
  it('tudo = sem limites', () => {
    expect(periodBounds({ kind: 'all' })).toEqual({ from: null, to: null })
  })

  it('ano, mês e dia viram [início, fim) locais — virada de ano incluída', () => {
    expect(periodBounds({ kind: 'year', year: 2025 })).toEqual({ from: local(2025, 1, 1), to: local(2026, 1, 1) })
    expect(periodBounds({ kind: 'month', year: 2026, month: 12 })).toEqual({ from: local(2026, 12, 1), to: local(2027, 1, 1) })
    expect(periodBounds({ kind: 'day', year: 2026, month: 12, day: 31 })).toEqual({ from: local(2026, 12, 31), to: local(2027, 1, 1) })
  })

  it('últimos N dias contam hoje', () => {
    const now = new Date(2026, 11, 4, 15, 30)
    expect(periodBounds({ kind: 'last', days: 1 }, now)).toEqual({ from: local(2026, 12, 4), to: local(2026, 12, 5) })
    expect(periodBounds({ kind: 'last', days: 7 }, now)).toEqual({ from: local(2026, 11, 28), to: local(2026, 12, 5) })
  })

  it('intervalo vale nos dois sentidos e é inclusivo no último dia', () => {
    const want = { from: local(2026, 3, 1), to: local(2026, 3, 16) }
    expect(periodBounds({ kind: 'range', start: '2026-03-01', end: '2026-03-15' })).toEqual(want)
    expect(periodBounds({ kind: 'range', start: '2026-03-15', end: '2026-03-01' })).toEqual(want)
  })

  it('intervalo com data inválida não filtra', () => {
    expect(periodBounds({ kind: 'range', start: '2026-02-30', end: '2026-03-01' })).toEqual({ from: null, to: null })
  })
})

describe('periodLabel', () => {
  it('fala português corrente', () => {
    expect(periodLabel({ kind: 'all' })).toBe('Todo o período')
    expect(periodLabel({ kind: 'year', year: 2025 })).toBe('2025')
    expect(periodLabel({ kind: 'month', year: 2026, month: 11 })).toBe('novembro de 2026')
    expect(periodLabel({ kind: 'day', year: 2026, month: 12, day: 4 })).toBe('4 de dezembro de 2026')
    expect(periodLabel({ kind: 'last', days: 1 })).toBe('Hoje')
    expect(periodLabel({ kind: 'last', days: 30 })).toBe('Últimos 30 dias')
  })

  it('encurta intervalos no mesmo mês e no mesmo ano', () => {
    expect(periodLabel({ kind: 'range', start: '2026-03-01', end: '2026-03-15' })).toBe('1 a 15 de março de 2026')
    expect(periodLabel({ kind: 'range', start: '2026-02-10', end: '2026-03-05' })).toBe('10 de fevereiro a 5 de março de 2026')
    expect(periodLabel({ kind: 'range', start: '2025-12-20', end: '2026-01-10' })).toBe('20 de dezembro de 2025 a 10 de janeiro de 2026')
    expect(periodLabel({ kind: 'range', start: '2026-03-01', end: '2026-03-01' })).toBe('1 de março de 2026')
  })

  it('samePeriod compara o conteúdo', () => {
    expect(samePeriod({ kind: 'last', days: 7 }, { kind: 'last', days: 7 })).toBe(true)
    expect(samePeriod({ kind: 'last', days: 7 }, { kind: 'last', days: 30 })).toBe(false)
  })
})

describe('parseFilters / filtersToParams', () => {
  it('padrão vira query vazia', () => {
    expect(filtersToParams(DEFAULT_FILTERS).toString()).toBe('')
  })

  it('ida e volta preserva filtros válidos', () => {
    const f = {
      ...DEFAULT_FILTERS,
      order: 'asc' as const,
      from: '2026-12-01T03:00:00.000Z',
      to: '2027-01-01T03:00:00.000Z',
      q: 'sala',
      folder: '6f1c2a34-8b9d-4e0f-a1b2-c3d4e5f6a7b8',
      module: 'render' as const,
      type: 'interior' as const,
      engine: 'mai27flash' as const,
      author: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
    }
    expect(parseFilters(filtersToParams(f))).toEqual(f)
  })

  it('valor estranho vira o padrão, nunca chega cru no banco', () => {
    const f = parseFilters(new URLSearchParams({
      order: 'random', from: '2026-12-01', to: 'amanhã', q: 'sala,(x)*%',
      folder: 'pasta; drop', module: 'admin', type: 'misto', engine: 'gpt-image', author: 'eu',
    }))
    expect(f).toEqual({ ...DEFAULT_FILTERS, q: 'sala x' })
  })

  it('"sem pasta" é aceito', () => {
    expect(parseFilters(new URLSearchParams({ folder: 'none' })).folder).toBe('none')
  })

  it('isIsoInstant exige data e hora', () => {
    expect(isIsoInstant('2026-12-04T03:00:00.000Z')).toBe(true)
    expect(isIsoInstant('2026-12-04T03:00:00-03:00')).toBe(true)
    expect(isIsoInstant('2026-12-04')).toBe(false)
    expect(isIsoInstant('2026-13-40T99:00:00Z')).toBe(false)
  })
})

describe('sanitizeSearch', () => {
  it('tira o que quebra o or=() do PostgREST e os curingas', () => {
    expect(sanitizeSearch('  sala, (estar)*  %"x\':;\\ ')).toBe('sala estar x')
  })
  it('corta em 60 caracteres e ignora não-texto', () => {
    expect(sanitizeSearch('a'.repeat(80))).toHaveLength(60)
    expect(sanitizeSearch(42)).toBe('')
  })
})

describe('calendário', () => {
  it('monthGrid começa no domingo e completa a última semana', () => {
    const dez = monthGrid(2026, 12)               // 1º de dezembro de 2026 é terça
    expect(dez[0]).toEqual([null, null, 1, 2, 3, 4, 5])
    expect(dez).toHaveLength(5)
    expect(dez[4]).toEqual([27, 28, 29, 30, 31, null, null])
    expect(monthGrid(2026, 2)).toHaveLength(4)    // fevereiro de 2026: domingo a sábado, 28 dias
  })

  it('rollupDays soma por mês e por ano', () => {
    const { years, months } = rollupDays({ '2026-12-04': 3, '2026-12-01': 2, '2026-11-30': 1, '2025-01-02': 4 })
    expect(years.get(2026)).toBe(6)
    expect(years.get(2025)).toBe(4)
    expect(months.get('2026-12')).toBe(5)
    expect(months.get('2026-11')).toBe(1)
  })

  it('zonedDayKeyFormatter agrupa pelo dia do fuso pedido', () => {
    const iso = '2026-12-05T02:30:00Z'          // 23h30 do dia 4 em São Paulo
    expect(zonedDayKeyFormatter('America/Sao_Paulo')(iso)).toBe('2026-12-04')
    expect(zonedDayKeyFormatter('UTC')(iso)).toBe('2026-12-05')
    expect(zonedDayKeyFormatter('Nao/Existe')(iso)).toBe('2026-12-04')
    expect(zonedDayKeyFormatter(null)('lixo')).toBeNull()
  })
})

describe('datas da grade', () => {
  it('cardDate e monthKeyOf seguem o fuso', () => {
    const iso = '2026-12-01T02:30:00Z'
    expect(cardDate(iso, 'America/Sao_Paulo', 2026)).toBe('30 nov · 23:30')
    expect(monthKeyOf(iso, 'America/Sao_Paulo')).toBe('2026-11')
    expect(monthKeyOf(iso, 'UTC')).toBe('2026-12')
    expect(cardDate(iso, 'UTC', 2027)).toBe('1 dez 2026 · 02:30')
  })
})

const baseRender: RenderItem = {
  id: '11111111-2222-4333-8444-555555555555',
  input_url: 'https://x/in.jpg',
  output_url: 'https://x/out.png?token=abc',
  ambient: 'interior',
  style: 'interior',
  lighting: 'dia',
  status: 'completed',
  cost_credits: 0,
  nodes_charged: 8,
  resolution: '2k',
  engine: 'mai27flash',
  created_at: '2026-12-04T12:00:00Z',
}

describe('renderCardLabels', () => {
  it('Renderizar 3.0 mostra o motor do 3.0 e a luz', () => {
    const L = renderCardLabels(baseRender)
    expect(L.module).toBe('render3')
    expect(L.title).toBe('Interior')
    expect(L.engine).toBe('Rigel 3.0')
    expect(L.sub).toBe('Dia · Rigel 3.0')
    expect(L.quality).toBe('2K')
    expect(L.nodes).toBe(8)
  })

  it('Ampliar 3.0 vira "Ampliação 2×"', () => {
    const L = renderCardLabels({ ...baseRender, ambient: 'upscale', style: 'upscale:ampliar3', lighting: '2x', engine: null })
    expect(L.module).toBe('upscale')
    expect(L.title).toBe('Ampliação 2×')
    expect(L.sub).toBe('Ampliar 3.0')
    expect(L.engine).toBe('Ampliar 3.0')
  })

  it('vídeo vira Animação', () => {
    const L = renderCardLabels({ ...baseRender, ambient: 'video', style: 'Rápido', lighting: '5s', engine: null })
    expect(L.module).toBe('video')
    expect(L.title).toBe('Animação')
    expect(L.sub.startsWith('Vídeo 5s')).toBe(true)
  })

  it('Planta 3.0 usa motor do 3.0 mas não vira Renderizar 3.0', () => {
    // a rota grava lighting null; o tipo da listagem diz string
    const L = renderCardLabels({ ...baseRender, ambient: 'planta humanizada', style: 'aquarela', lighting: null as unknown as string, engine: 'seedream55' })
    expect(L.module).toBe('plan3')
    expect(L.title).toBe('Planta humanizada')
    expect(L.sub).toBe('Aquarela')
    expect(L.engine).toBe('Planta Humanizada 3.0')
    expect(L.quality).toBe('2K')
    // a clássica (Vega) segue como antes
    expect(renderCardLabels({ ...baseRender, ambient: 'planta humanizada', style: 'realista', engine: 'vega' }).module).toBe('render')
  })

  it('clássico não repete o título na segunda linha', () => {
    const L = renderCardLabels({ ...baseRender, ambient: 'interior', style: 'interior', lighting: 'noite', engine: 'vega' })
    expect(L.module).toBe('render')
    expect(L.title).toBe('Interior')
    expect(L.sub).toBe('Noite')
    expect(L.engine).toBe('Vega')
  })
})

describe('download', () => {
  it('extensão sai do caminho, não da query da URL assinada', () => {
    expect(fileExtension('https://x/a/b.png?token=abc.jpg', false)).toBe('png')
    expect(fileExtension('https://x/a/b.jpeg', false)).toBe('jpg')
    expect(fileExtension('https://x/a/b', true)).toBe('mp4')
    expect(fileExtension('https://x/a/b', false)).toBe('jpg')
  })

  it('nome sem acento e pelo proxy', () => {
    expect(downloadFilename('Renderizar 3.0', baseRender.id, baseRender.output_url!)).toBe('spacenode-renderizar-3-0-11111111.png')
    expect(downloadFilename('Edição', 'abcdef0123', 'https://x/e.webp')).toBe('spacenode-edicao-abcdef01.webp')
    expect(downloadHref(null, 'x', 'y')).toBeNull()
    expect(downloadHref('https://x/e.webp', 'Vista', 'abcdef0123')?.startsWith('/api/download?url=')).toBe(true)
  })
})
