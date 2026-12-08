import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { otherKey, questionIn, questionsOf, visibleQuestions } from '@/lib/beta-feedback/form'
import { FORM_IDS, FORMS, GERAL_FORM, PROJETO_FORM } from '@/lib/beta-feedback/forms'
import { missingRequired, parseFeedback } from '@/lib/beta-feedback/parse'
import {
  checkinIndices, feedbackCsv, formatAnswer, geralIndices, summarizeForm, weekOf, type FeedbackRow,
} from '@/lib/beta-feedback/summary'

const geral = {
  atuacao: 'interiores',
  frequencia: 'semanal',
  ferramentas: ['renderizar', 'editar'],
  umux_atende: 6,
  umux_facil: 5,
  nps: 9,
}

const FOLDER = '3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c'
const checkin = {
  projeto: { folderId: null, name: 'Casa do Lago' },
  fase: 'andamento',
  facilidade: 5,
}

describe('fichas: definição', () => {
  it.each(FORM_IDS)('%s: ids únicos, opções únicas, grade e seções condicionais apontam para o que existe', id => {
    const form = FORMS[id]
    const ids = questionsOf(form).map(q => q.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const q of questionsOf(form)) {
      if ('options' in q) expect(new Set(q.options.map(o => o.id)).size).toBe(q.options.length)
      if (q.kind === 'grid') expect(questionIn(form, q.from)?.kind).toBe('multi')
    }
    for (const s of form.sections) {
      if (!s.when) continue
      const q = questionIn(form, s.when.question)
      expect(q && 'options' in q).toBe(true)
      for (const v of s.when.in) expect(q && 'options' in q && q.options.some(o => o.id === v)).toBe(true)
      // Pergunta obrigatória numa seção condicional travaria quem não vê a seção.
      expect(s.questions.some(x => x.required)).toBe(false)
    }
  })

  it('a ficha do check-in esconde a entrega e a equipe até a resposta pedir', () => {
    const shown = (a: Record<string, unknown>) => visibleQuestions(PROJETO_FORM, a).map(q => q.id)
    expect(shown(checkin)).not.toContain('cliente')
    expect(shown({ ...checkin, fase: 'entregue' })).toContain('cliente')
    expect(shown({ ...checkin, pessoas: '1' })).not.toContain('padrao')
    expect(shown({ ...checkin, pessoas: '3+' })).toContain('padrao')
  })
})

describe('parseFeedback: ficha geral', () => {
  it('aceita a ficha mínima e limpa o que veio vazio', () => {
    expect(parseFeedback(GERAL_FORM, { ...geral, incidente: '   ', origem: [] })).toEqual({ ok: true, answers: geral })
  })

  it('aponta a primeira obrigatória que falta', () => {
    const rest: Record<string, unknown> = { ...geral }
    delete rest.nps
    expect(parseFeedback(GERAL_FORM, rest)).toEqual({ ok: false, error: 'Responda esta pergunta.', field: 'nps' })
    expect(missingRequired(GERAL_FORM, {})).toEqual(['atuacao', 'frequencia', 'ferramentas', 'umux_atende', 'umux_facil', 'nps'])
  })

  it('recusa pergunta desconhecida (inclusive de outra ficha), opção fora da lista e nota fora da escala', () => {
    expect(parseFeedback(GERAL_FORM, { ...geral, hack: 'x' }).ok).toBe(false)
    expect(parseFeedback(GERAL_FORM, { ...geral, facilidade: 5 }).ok).toBe(false)
    expect(parseFeedback(GERAL_FORM, { ...geral, atuacao: 'astronauta' })).toMatchObject({ ok: false, field: 'atuacao' })
    expect(parseFeedback(GERAL_FORM, { ...geral, nps: 11 })).toMatchObject({ ok: false, field: 'nps' })
    expect(parseFeedback(GERAL_FORM, { ...geral, umux_facil: 4.5 })).toMatchObject({ ok: false, field: 'umux_facil' })
  })

  it('respeita o limite de três prioridades e a opção que exclui as outras', () => {
    expect(parseFeedback(GERAL_FORM, { ...geral, prioridades: ['lote', 'aviso', 'cliente', 'prancha'] })).toMatchObject({ ok: false, field: 'prioridades' })
    expect(parseFeedback(GERAL_FORM, { ...geral, travas: ['nenhuma', 'erro'] })).toMatchObject({ ok: false, field: 'travas' })
    const ok = parseFeedback(GERAL_FORM, { ...geral, travas: ['erro', 'motor', 'erro'] })
    // Sem repetição e na ordem da ficha.
    expect(ok.ok && ok.answers.travas).toEqual(['motor', 'erro'])
  })

  it('nota só para ferramenta marcada; nota vazia some', () => {
    expect(parseFeedback(GERAL_FORM, { ...geral, notas: { animar: { resultado: 4 } } })).toMatchObject({ ok: false, field: 'notas' })
    const r = parseFeedback(GERAL_FORM, { ...geral, notas: { renderizar: { resultado: 5, facilidade: 3 }, editar: {} } })
    expect(r.ok && r.answers.notas).toEqual({ renderizar: { resultado: 5, facilidade: 3 } })
  })

  it('texto de "Outra" só fica com a opção marcada', () => {
    const r = parseFeedback(GERAL_FORM, { ...geral, atuacao: 'outro', [otherKey('atuacao')]: ' Cenografia ', [otherKey('fora')]: 'ignorado' })
    expect(r.ok && r.answers).toMatchObject({ atuacao: 'outro', atuacao__outro: 'Cenografia' })
    expect(r.ok && 'fora__outro' in r.answers).toBe(false)
    expect(parseFeedback(GERAL_FORM, { ...geral, atuacao: 'outro', [otherKey('atuacao')]: 'x'.repeat(201) })).toMatchObject({ ok: false, field: 'atuacao' })
  })

  it('texto longo demais é recusado', () => {
    expect(parseFeedback(GERAL_FORM, { ...geral, extra: 'x'.repeat(2001) })).toMatchObject({ ok: false, field: 'extra' })
  })
})

describe('parseFeedback: check-in do projeto', () => {
  it('obrigatórias: projeto, fase e facilidade', () => {
    expect(missingRequired(PROJETO_FORM, {})).toEqual(['projeto', 'fase', 'facilidade'])
    expect(parseFeedback(PROJETO_FORM, checkin)).toEqual({ ok: true, answers: checkin })
  })

  it('o projeto é uma pasta (uuid) ou um nome; nunca os dois em branco', () => {
    expect(parseFeedback(PROJETO_FORM, { ...checkin, projeto: { folderId: null, name: '  ' } })).toMatchObject({ ok: false, field: 'projeto' })
    expect(parseFeedback(PROJETO_FORM, { ...checkin, projeto: { folderId: 'pasta-1', name: '' } })).toMatchObject({ ok: false, field: 'projeto' })
    expect(parseFeedback(PROJETO_FORM, { ...checkin, projeto: { folderId: null, name: 'x'.repeat(81) } })).toMatchObject({ ok: false, field: 'projeto' })
    expect(parseFeedback(PROJETO_FORM, { ...checkin, projeto: { folderId: FOLDER, name: '', extra: 1 } })).toMatchObject({ ok: false, field: 'projeto' })
    const r = parseFeedback(PROJETO_FORM, { ...checkin, projeto: { folderId: FOLDER } })
    expect(r.ok && r.answers.projeto).toEqual({ folderId: FOLDER, name: '' })
  })

  it('resposta de seção escondida some (a entrega com o projeto em andamento)', () => {
    const r = parseFeedback(PROJETO_FORM, { ...checkin, cliente: 'aprovou', padrao: 4, pessoas: '1' })
    expect(r).toEqual({ ok: true, answers: { ...checkin, pessoas: '1' } })
    const delivered = parseFeedback(PROJETO_FORM, { ...checkin, fase: 'entregue', cliente: 'aprovou' })
    expect(delivered.ok && delivered.answers.cliente).toBe('aprovou')
  })

  it('"nada atrasou" não combina com o resto', () => {
    expect(parseFeedback(PROJETO_FORM, { ...checkin, atrasos: ['nada', 'espera'] })).toMatchObject({ ok: false, field: 'atrasos' })
  })
})

const row = (over: Partial<FeedbackRow> & { answers: FeedbackRow['answers'] }): FeedbackRow => ({
  id: Math.random().toString(36).slice(2),
  user_id: 'u1',
  form: 'geral',
  form_version: 1,
  context: { plan: 'pro', renders_total: 10, renders_30d: 3 },
  internal: false,
  workspace_id: null,
  folder_id: null,
  created_at: '2026-12-08T15:00:00.000Z',
  ...over,
})

describe('resumo da ficha geral', () => {
  it('NPS, UMUX-Lite e "faria muita falta" sem contar a equipe nem o check-in', () => {
    const rows = [
      row({ user_id: 'a', answers: { ...geral, nps: 10, umux_atende: 7, umux_facil: 7, sem_spacenode: 'muita', travas: ['erro', 'motor'] } }),
      row({ user_id: 'b', answers: { ...geral, nps: 8, umux_atende: 4, umux_facil: 4, sem_spacenode: 'pouca', travas: ['erro'] } }),
      row({ user_id: 'c', answers: { ...geral, nps: 3, umux_atende: 1, umux_facil: 1, travas: ['custo'] } }),
      row({ user_id: 'staff', internal: true, answers: { ...geral, nps: 0 } }),
      row({ user_id: 'd', form: 'projeto', answers: { ...checkin } }),
    ]
    const s = summarizeForm(GERAL_FORM, rows)
    expect(s.responses).toBe(3)
    expect(s.choices.travas.counts.map(c => [c.id, c.count])).toEqual([['erro', 2], ['motor', 1], ['custo', 1]])
    const i = geralIndices(GERAL_FORM, rows)
    expect(i.nps).toEqual({ score: 0, promoters: 1, passives: 1, detractors: 1, answered: 3 })
    expect(i.umux).toEqual({ score: 50, answered: 3 })
    expect(i.pmf).toEqual({ share: 0.5, answered: 2 })
  })

  it('médias por ferramenta só entre quem deu nota', () => {
    const s = summarizeForm(GERAL_FORM, [
      row({ answers: { ...geral, notas: { renderizar: { resultado: 5, facilidade: 2 } } } }),
      row({ answers: { ...geral, notas: { renderizar: { resultado: 4 } } } }),
    ])
    expect(s.tools.find(t => t.id === 'renderizar')).toEqual({ id: 'renderizar', label: 'Renderizar', n: 2, means: { resultado: 4.5, facilidade: 2 } })
    expect(s.tools.find(t => t.id === 'editar')?.means).toEqual({ resultado: null, facilidade: null })
  })
})

describe('resumo do check-in', () => {
  it('a semana começa na segunda, no horário de Brasília', () => {
    expect(weekOf('2026-12-08T15:00:00.000Z')).toBe('2026-12-07') // terça
    expect(weekOf('2026-12-07T02:30:00.000Z')).toBe('2026-11-30') // domingo 23h30 em Brasília
    expect(weekOf('2026-12-07T03:30:00.000Z')).toBe('2026-12-07') // segunda 00h30 em Brasília
    expect(weekOf('2026-12-14T02:00:00.000Z')).toBe('2026-12-07') // domingo 23h em Brasília
    expect(weekOf('2026-12-14T03:00:00.000Z')).toBe('2026-12-14') // segunda 00h
  })

  it('projetos distintos, aprovou de primeira (sem "ainda não viu") e médias por semana', () => {
    const c = (over: Partial<FeedbackRow>, answers: Record<string, unknown>) =>
      row({ form: 'projeto', ...over, answers: { ...checkin, ...answers } as FeedbackRow['answers'] })
    const rows = [
      c({ folder_id: FOLDER, created_at: '2026-12-08T15:00:00.000Z' }, { projeto: { folderId: FOLDER, name: 'Casa do Lago' }, facilidade: 6, fidelidade: 4 }),
      c({ folder_id: FOLDER, user_id: 'u2', created_at: '2026-12-09T15:00:00.000Z' }, { projeto: { folderId: FOLDER, name: 'Casa do Lago' }, fase: 'entregue', cliente: 'aprovou', facilidade: 4 }),
      c({ created_at: '2026-12-01T15:00:00.000Z' }, { projeto: { folderId: null, name: 'Loja Centro' }, fase: 'entregue', cliente: 'ajustes', facilidade: 3 }),
      c({ created_at: '2026-12-02T15:00:00.000Z' }, { projeto: { folderId: null, name: ' loja centro ' }, fase: 'entregue', cliente: 'nao-viu', facilidade: 2 }),
      c({ internal: true }, { facilidade: 1 }),
    ]
    const i = checkinIndices(PROJETO_FORM, rows)
    expect(i.projects).toBe(2)
    expect(i.delivered).toBe(3)
    expect(i.approvedFirst).toEqual({ share: 0.5, answered: 2 })
    expect(i.weeks).toEqual([
      { week: '2026-12-07', checkins: 2, facilidade: 5, fidelidade: 4, coerencia: null },
      { week: '2026-11-30', checkins: 2, facilidade: 2.5, fidelidade: null, coerencia: null },
    ])
  })
})

describe('CSV e texto corrido', () => {
  it('escreve "Outra" com o texto, notas por ferramenta e o projeto', () => {
    const answers = { ...geral, atuacao: 'outro', atuacao__outro: 'Cenografia', notas: { renderizar: { resultado: 5 } } }
    expect(formatAnswer(GERAL_FORM, questionIn(GERAL_FORM, 'atuacao')!, answers)).toBe('Outra: Cenografia')
    expect(formatAnswer(GERAL_FORM, questionIn(GERAL_FORM, 'notas')!, answers)).toBe('Renderizar (resultado 5)')
    const project = questionIn(PROJETO_FORM, 'projeto')!
    expect(formatAnswer(PROJETO_FORM, project, { projeto: { folderId: FOLDER, name: 'Casa do Lago' } })).toBe('Casa do Lago (pasta do Histórico)')
  })

  it('abre com BOM, protege fórmula e aspas', () => {
    const csv = feedbackCsv(
      GERAL_FORM,
      [row({ answers: { ...geral, extra: '=HYPERLINK("x")' } })],
      { u1: { name: 'Ana, Arquitetura', email: 'ana@example.com' } },
    )
    expect(csv.charCodeAt(0)).toBe(0xfeff)
    expect(csv).toContain('"Ana, Arquitetura"')
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`)
  })

  it('cada ficha no seu CSV, com a equipe e as imagens da pasta', () => {
    const rows = [
      row({ answers: { ...geral } }),
      row({ form: 'projeto', workspace_id: 'w1', context: { plan: 'studio', period_days: 7, folder_images_period: 12 }, answers: { ...checkin } as FeedbackRow['answers'] }),
    ]
    const csv = feedbackCsv(PROJETO_FORM, rows, {}, { w1: 'Estúdio Norte' })
    const lines = csv.trim().split('\r\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('equipe,interna,plano')
    expect(lines[1]).toContain('Estúdio Norte')
    expect(lines[1]).toContain(',7,12,')
  })
})

// ── Rota ────────────────────────────────────────────────────────────────────
const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), access: vi.fn(), rateLimit: vi.fn(), insert: vi.fn(), balance: vi.fn(), folder: vi.fn(),
}))
vi.mock('@/lib/auth/request-user', () => ({ getRequestUser: mocks.getUser }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: mocks.rateLimit }))
vi.mock('@/lib/beta-feedback/access', () => ({ getBetaFeedbackAccess: mocks.access }))
vi.mock('@/lib/beta-feedback/folders', () => ({ resolveProjectFolder: mocks.folder }))
vi.mock('@/lib/workspaces/balance', () => ({ getPayerBalance: mocks.balance }))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => table === 'renders'
      ? { select: () => ({ eq: () => ({ eq: () => Object.assign(Promise.resolve({ count: 7 }), { gte: () => Promise.resolve({ count: 2 }) }) }) }) }
      : { insert: (row: unknown) => { mocks.insert(row); return { select: () => ({ single: () => Promise.resolve({ data: { id: 'f1', created_at: '2026-12-08T15:00:00.000Z' }, error: null }) }) } } },
  }),
}))
import { POST } from '@/app/api/beta/feedback/route'

const url = 'https://spacenode.app/api/beta/feedback'
const post = (body: unknown, origin = 'https://spacenode.app') =>
  new NextRequest(url, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) })

const ACCESS = { allowed: true, participant: true, tester: true, team: null, staff: false, cadenceDays: 14 }
const TEAM = { id: 'w1', name: 'Estúdio Norte', cadenceDays: 7 }

describe('POST /api/beta/feedback', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getUser.mockResolvedValue({ user: { id: 'u1', email: 'ana@example.com' } })
    mocks.access.mockResolvedValue(ACCESS)
    mocks.rateLimit.mockResolvedValue({ allowed: true })
    mocks.balance.mockResolvedValue({ planId: 'pro' })
  })

  it('recusa outra origem, ficha desconhecida e quem não está no grupo', async () => {
    expect((await POST(post({ form: 'geral', answers: geral }, 'https://evil.example'))).status).toBe(403)
    expect((await POST(post({ form: 'outra', answers: geral }))).status).toBe(400)
    expect((await POST(post({ form: 'geral', answers: geral, extra: 1 }))).status).toBe(400)
    expect((await POST(post(geral))).status).toBe(400)
    mocks.access.mockResolvedValue({ allowed: false })
    expect((await POST(post({ form: 'geral', answers: geral }))).status).toBe(404)
    expect(mocks.insert).not.toHaveBeenCalled()
  })

  it('devolve o campo com problema', async () => {
    const res = await POST(post({ form: 'geral', answers: { ...geral, nps: 12 } }))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ field: 'nps' })
  })

  it('grava a ficha geral limpa, com a versão e o retrato da conta', async () => {
    const res = await POST(post({ form: 'geral', answers: { ...geral, incidente: '  travou no Editar  ' } }))
    expect(res.status).toBe(201)
    expect(mocks.insert).toHaveBeenCalledWith({
      user_id: 'u1',
      form: 'geral',
      form_version: GERAL_FORM.version,
      answers: { ...geral, incidente: 'travou no Editar' },
      context: { plan: 'pro', renders_total: 7, renders_30d: 2 },
      workspace_id: null,
      folder_id: null,
      internal: false,
    })
  })

  it('check-in com pasta: confere a dona, usa o nome do Histórico e guarda as imagens do período', async () => {
    mocks.access.mockResolvedValue({ ...ACCESS, team: TEAM, cadenceDays: 7 })
    mocks.folder.mockResolvedValue({ id: FOLDER, name: 'Casa do Lago / Cozinha', imagesPeriod: 12, imagesTotal: 40 })
    const res = await POST(post({ form: 'projeto', answers: { ...checkin, projeto: { folderId: FOLDER, name: 'nome do navegador' } } }))
    expect(res.status).toBe(201)
    expect(mocks.folder).toHaveBeenCalledWith(expect.anything(), 'u1', FOLDER, 7, 'w1')
    expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({
      form: 'projeto',
      form_version: PROJETO_FORM.version,
      answers: { ...checkin, projeto: { folderId: FOLDER, name: 'Casa do Lago / Cozinha' } },
      context: { plan: 'pro', renders_total: 7, renders_30d: 2, period_days: 7, folder_images_period: 12, folder_images_total: 40 },
      workspace_id: 'w1',
      folder_id: FOLDER,
    }))
  })

  it('check-in com pasta de outra pessoa é recusado', async () => {
    mocks.folder.mockResolvedValue(null)
    const res = await POST(post({ form: 'projeto', answers: { ...checkin, projeto: { folderId: FOLDER, name: '' } } }))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ field: 'projeto', error: 'Essa pasta não está no seu Histórico.' })
    expect(mocks.folder).toHaveBeenCalledWith(expect.anything(), 'u1', FOLDER, 14, null)
    expect(mocks.insert).not.toHaveBeenCalled()

    mocks.access.mockResolvedValue({ ...ACCESS, team: TEAM, cadenceDays: 7 })
    const team = await POST(post({ form: 'projeto', answers: { ...checkin, projeto: { folderId: FOLDER, name: '' } } }))
    expect(await team.json()).toMatchObject({ field: 'projeto', error: 'Essa pasta não está no Histórico da sua equipe.' })
  })

  it('check-in sem pasta fica com o nome escrito', async () => {
    await POST(post({ form: 'projeto', answers: checkin }))
    expect(mocks.folder).not.toHaveBeenCalled()
    expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({
      answers: checkin,
      folder_id: null,
      context: expect.objectContaining({ period_days: 14 }),
    }))
  })

  it('envio da equipe SpaceNode entra como interno', async () => {
    mocks.access.mockResolvedValue({ ...ACCESS, staff: true })
    await POST(post({ form: 'geral', answers: geral }))
    expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({ internal: true }))
  })

  it('segura quem manda fichas demais', async () => {
    mocks.rateLimit.mockResolvedValue({ allowed: false })
    expect((await POST(post({ form: 'geral', answers: geral }))).status).toBe(429)
    expect(mocks.insert).not.toHaveBeenCalled()
  })
})
