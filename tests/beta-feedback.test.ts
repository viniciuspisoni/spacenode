import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { BETA_FEEDBACK_QUESTIONS, BETA_FEEDBACK_VERSION, otherKey } from '@/lib/beta-feedback/form'
import { missingRequired, parseBetaFeedback } from '@/lib/beta-feedback/parse'
import { betaFeedbackCsv, formatAnswer, summarizeBetaFeedback, type FeedbackRow } from '@/lib/beta-feedback/summary'

const minimal = {
  atuacao: 'interiores',
  frequencia: 'semanal',
  ferramentas: ['renderizar', 'editar'],
  umux_atende: 6,
  umux_facil: 5,
  nps: 9,
}

describe('ficha beta: perguntas', () => {
  it('ids únicos e opções únicas dentro de cada pergunta', () => {
    const ids = BETA_FEEDBACK_QUESTIONS.map(q => q.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const q of BETA_FEEDBACK_QUESTIONS) {
      if ('options' in q) expect(new Set(q.options.map(o => o.id)).size).toBe(q.options.length)
    }
  })

  it('a grade aponta para uma pergunta de múltipla escolha que existe', () => {
    for (const q of BETA_FEEDBACK_QUESTIONS) {
      if (q.kind !== 'grid') continue
      expect(BETA_FEEDBACK_QUESTIONS.find(x => x.id === q.from)?.kind).toBe('multi')
    }
  })
})

describe('parseBetaFeedback', () => {
  it('aceita a ficha mínima e limpa o que veio vazio', () => {
    const r = parseBetaFeedback({ ...minimal, incidente: '   ', origem: [] })
    expect(r).toEqual({ ok: true, answers: minimal })
  })

  it('aponta a primeira obrigatória que falta', () => {
    const { nps: _nps, ...rest } = minimal
    void _nps
    expect(parseBetaFeedback(rest)).toEqual({ ok: false, error: 'Responda esta pergunta.', field: 'nps' })
    expect(missingRequired({})).toEqual(['atuacao', 'frequencia', 'ferramentas', 'umux_atende', 'umux_facil', 'nps'])
  })

  it('recusa pergunta desconhecida, opção fora da lista e nota fora da escala', () => {
    expect(parseBetaFeedback({ ...minimal, hack: 'x' }).ok).toBe(false)
    expect(parseBetaFeedback({ ...minimal, atuacao: 'astronauta' })).toMatchObject({ ok: false, field: 'atuacao' })
    expect(parseBetaFeedback({ ...minimal, nps: 11 })).toMatchObject({ ok: false, field: 'nps' })
    expect(parseBetaFeedback({ ...minimal, umux_facil: 4.5 })).toMatchObject({ ok: false, field: 'umux_facil' })
  })

  it('respeita o limite de três prioridades e a opção que exclui as outras', () => {
    expect(parseBetaFeedback({ ...minimal, prioridades: ['lote', 'aviso', 'cliente', 'prancha'] })).toMatchObject({ ok: false, field: 'prioridades' })
    expect(parseBetaFeedback({ ...minimal, travas: ['nenhuma', 'erro'] })).toMatchObject({ ok: false, field: 'travas' })
    const ok = parseBetaFeedback({ ...minimal, travas: ['erro', 'motor', 'erro'] })
    // Sem repetição e na ordem da ficha.
    expect(ok.ok && ok.answers.travas).toEqual(['motor', 'erro'])
  })

  it('nota só para ferramenta marcada; nota vazia some', () => {
    expect(parseBetaFeedback({ ...minimal, notas: { animar: { resultado: 4 } } })).toMatchObject({ ok: false, field: 'notas' })
    const r = parseBetaFeedback({ ...minimal, notas: { renderizar: { resultado: 5, facilidade: 3 }, editar: {} } })
    expect(r.ok && r.answers.notas).toEqual({ renderizar: { resultado: 5, facilidade: 3 } })
  })

  it('texto de "Outra" só fica com a opção marcada', () => {
    const r = parseBetaFeedback({ ...minimal, atuacao: 'outro', [otherKey('atuacao')]: ' Cenografia ', [otherKey('fora')]: 'ignorado' })
    expect(r.ok && r.answers).toMatchObject({ atuacao: 'outro', atuacao__outro: 'Cenografia' })
    expect(r.ok && 'fora__outro' in r.answers).toBe(false)
    expect(parseBetaFeedback({ ...minimal, atuacao: 'outro', [otherKey('atuacao')]: 'x'.repeat(201) })).toMatchObject({ ok: false, field: 'atuacao' })
  })

  it('texto longo demais é recusado', () => {
    expect(parseBetaFeedback({ ...minimal, extra: 'x'.repeat(2001) })).toMatchObject({ ok: false, field: 'extra' })
  })
})

const row = (over: Partial<FeedbackRow> & { answers: FeedbackRow['answers'] }): FeedbackRow => ({
  id: Math.random().toString(36).slice(2),
  user_id: 'u1',
  form_version: BETA_FEEDBACK_VERSION,
  context: { plan: 'pro', renders_total: 10, renders_30d: 3 },
  internal: false,
  created_at: '2026-12-08T15:00:00.000Z',
  ...over,
})

describe('summarizeBetaFeedback', () => {
  it('NPS, UMUX-Lite e "faria muita falta" sem contar a equipe', () => {
    const s = summarizeBetaFeedback([
      row({ user_id: 'a', answers: { ...minimal, nps: 10, umux_atende: 7, umux_facil: 7, sem_spacenode: 'muita', travas: ['erro', 'motor'] } }),
      row({ user_id: 'b', answers: { ...minimal, nps: 8, umux_atende: 4, umux_facil: 4, sem_spacenode: 'pouca', travas: ['erro'] } }),
      row({ user_id: 'c', answers: { ...minimal, nps: 3, umux_atende: 1, umux_facil: 1, travas: ['custo'] } }),
      row({ user_id: 'staff', internal: true, answers: { ...minimal, nps: 0 } }),
    ])
    expect(s.responses).toBe(3)
    expect(s.nps).toEqual({ score: 0, promoters: 1, passives: 1, detractors: 1, answered: 3 })
    expect(s.umux).toEqual({ score: 50, answered: 3 })
    expect(s.pmf).toEqual({ share: 0.5, answered: 2 })
    expect(s.choices.travas.counts.map(c => [c.id, c.count])).toEqual([['erro', 2], ['motor', 1], ['custo', 1]])
  })

  it('médias por ferramenta só entre quem deu nota', () => {
    const s = summarizeBetaFeedback([
      row({ answers: { ...minimal, notas: { renderizar: { resultado: 5, facilidade: 2 } } } }),
      row({ answers: { ...minimal, notas: { renderizar: { resultado: 4 } } } }),
    ])
    expect(s.tools.find(t => t.id === 'renderizar')).toEqual({ id: 'renderizar', label: 'Renderizar', n: 2, means: { resultado: 4.5, facilidade: 2 } })
    expect(s.tools.find(t => t.id === 'editar')?.means).toEqual({ resultado: null, facilidade: null })
  })
})

describe('CSV e texto corrido', () => {
  it('escreve "Outra" com o texto e notas por ferramenta', () => {
    const answers = { ...minimal, atuacao: 'outro', atuacao__outro: 'Cenografia', notas: { renderizar: { resultado: 5 } } }
    expect(formatAnswer(BETA_FEEDBACK_QUESTIONS.find(q => q.id === 'atuacao')!, answers)).toBe('Outra: Cenografia')
    expect(formatAnswer(BETA_FEEDBACK_QUESTIONS.find(q => q.id === 'notas')!, answers)).toBe('Renderizar (resultado 5)')
  })

  it('abre com BOM, protege fórmula e aspas', () => {
    const csv = betaFeedbackCsv(
      [row({ answers: { ...minimal, extra: '=HYPERLINK("x")' } })],
      { u1: { name: 'Ana, Arquitetura', email: 'ana@example.com' } },
    )
    expect(csv.charCodeAt(0)).toBe(0xfeff)
    expect(csv).toContain('"Ana, Arquitetura"')
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`)
  })
})

// ── Rota ────────────────────────────────────────────────────────────────────
const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), access: vi.fn(), rateLimit: vi.fn(), insert: vi.fn(), balance: vi.fn(),
}))
vi.mock('@/lib/auth/request-user', () => ({ getRequestUser: mocks.getUser }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: mocks.rateLimit }))
vi.mock('@/lib/beta-feedback/access', () => ({ getBetaFeedbackAccess: mocks.access }))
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

describe('POST /api/beta/feedback', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getUser.mockResolvedValue({ user: { id: 'u1', email: 'ana@example.com' } })
    mocks.access.mockResolvedValue({ allowed: true, tester: true, staff: false, lastSubmittedAt: null })
    mocks.rateLimit.mockResolvedValue({ allowed: true })
    mocks.balance.mockResolvedValue({ planId: 'pro' })
  })

  it('recusa outra origem e quem não está no grupo', async () => {
    expect((await POST(post(minimal, 'https://evil.example'))).status).toBe(403)
    mocks.access.mockResolvedValue({ allowed: false, tester: false, staff: false, lastSubmittedAt: null })
    expect((await POST(post(minimal))).status).toBe(404)
    expect(mocks.insert).not.toHaveBeenCalled()
  })

  it('devolve o campo com problema', async () => {
    const res = await POST(post({ ...minimal, nps: 12 }))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ field: 'nps' })
  })

  it('grava a ficha limpa, com a versão e o retrato da conta', async () => {
    const res = await POST(post({ ...minimal, incidente: '  travou no Editar  ' }))
    expect(res.status).toBe(201)
    expect(mocks.insert).toHaveBeenCalledWith({
      user_id: 'u1',
      form_version: BETA_FEEDBACK_VERSION,
      answers: { ...minimal, incidente: 'travou no Editar' },
      context: { plan: 'pro', renders_total: 7, renders_30d: 2 },
      internal: false,
    })
  })

  it('envio da equipe entra como interno', async () => {
    mocks.access.mockResolvedValue({ allowed: true, tester: true, staff: true, lastSubmittedAt: null })
    await POST(post(minimal))
    expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({ internal: true }))
  })

  it('segura quem manda fichas demais', async () => {
    mocks.rateLimit.mockResolvedValue({ allowed: false })
    expect((await POST(post(minimal))).status).toBe(429)
    expect(mocks.insert).not.toHaveBeenCalled()
  })
})
