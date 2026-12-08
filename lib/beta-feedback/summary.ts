// Resumo das fichas beta para o painel /admin/beta. Funções puras: recebem as
// linhas já lidas do banco. Envio interno (equipe testando) fica fora dos números.

import {
  OTHER, otherKey, optionLabel, questionIn, questionsOf,
  type FeedbackAnswers, type FeedbackFormDef, type FormId, type GridQuestion, type ProjectAnswer, type Question,
} from './form'

export type FeedbackRow = {
  id: string
  user_id: string
  form: FormId
  form_version: number
  answers: FeedbackAnswers
  context: {
    plan?: string
    renders_total?: number
    renders_30d?: number
    period_days?: number
    folder_images_period?: number
    folder_images_total?: number
  } | null
  internal: boolean
  workspace_id: string | null
  folder_id: string | null
  created_at: string
}

export type ChoiceCount = { id: string; label: string; count: number; share: number }
export type Mean = { mean: number | null; answered: number }

export type FormSummary = {
  responses: number
  respondents: number
  choices: Record<string, { answered: number; counts: ChoiceCount[] }>
  scales: Record<string, Mean>
  tools: { id: string; label: string; n: number; means: Record<string, number | null> }[]
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const round1 = (n: number) => Math.round(n * 10) / 10

/** Só as fichas que contam: desta ficha e de fora da equipe SpaceNode. */
export const countable = (form: FeedbackFormDef, rows: FeedbackRow[]) =>
  rows.filter(r => r.form === form.id && !r.internal)

function countChoices(question: Question & { options: { id: string; label: string }[] }, rows: FeedbackRow[]) {
  const counts = new Map<string, number>()
  let answered = 0
  for (const row of rows) {
    const value = row.answers[question.id]
    const ids = Array.isArray(value) ? value : typeof value === 'string' ? [value] : []
    if (!ids.length) continue
    answered++
    for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  const list = question.options
    .map(o => ({ id: o.id, label: o.label, count: counts.get(o.id) ?? 0, share: answered ? (counts.get(o.id) ?? 0) / answered : 0 }))
    .filter(c => c.count > 0)
  // Múltipla escolha: do mais marcado ao menos. Escolha única: na ordem da ficha (é uma escala).
  if (question.kind === 'multi') list.sort((a, b) => b.count - a.count)
  return { answered, counts: list }
}

export function meanOf(rows: FeedbackRow[], questionId: string): Mean {
  const values = rows.map(r => r.answers[questionId]).filter((v): v is number => typeof v === 'number')
  const m = mean(values)
  return { mean: m === null ? null : round1(m), answered: values.length }
}

export function summarizeForm(form: FeedbackFormDef, all: FeedbackRow[]): FormSummary {
  const rows = countable(form, all)
  const choices: FormSummary['choices'] = {}
  const scales: FormSummary['scales'] = {}
  for (const q of questionsOf(form)) {
    if (q.kind === 'single' || q.kind === 'multi') choices[q.id] = countChoices(q, rows)
    if (q.kind === 'scale') scales[q.id] = meanOf(rows, q.id)
  }

  const tools: FormSummary['tools'] = []
  const grid = questionsOf(form).find((q): q is GridQuestion => q.kind === 'grid')
  const toolQuestion = grid ? questionIn(form, grid.from) : undefined
  if (grid && toolQuestion && 'options' in toolQuestion) {
    for (const tool of toolQuestion.options) {
      const used = rows.filter(r => Array.isArray(r.answers[grid.from]) && (r.answers[grid.from] as string[]).includes(tool.id)).length
      if (!used) continue
      const scored = rows.map(r => (r.answers[grid.id] as Record<string, Record<string, number>> | undefined)?.[tool.id]).filter(Boolean) as Record<string, number>[]
      const means: Record<string, number | null> = {}
      for (const dim of grid.dims) {
        const m = mean(scored.map(s => s[dim.id]).filter((v): v is number => typeof v === 'number'))
        means[dim.id] = m === null ? null : round1(m)
      }
      tools.push({ id: tool.id, label: tool.label, n: used, means })
    }
    tools.sort((a, b) => b.n - a.n)
  }

  return { responses: rows.length, respondents: new Set(rows.map(r => r.user_id)).size, choices, scales, tools }
}

// ── Ficha geral: NPS, UMUX-Lite e "faria muita falta" ─────────────────────────
export type GeralIndices = {
  /** NPS de −100 a 100; null sem respostas. */
  nps: { score: number; promoters: number; passives: number; detractors: number; answered: number } | null
  /** UMUX-Lite de 0 a 100 (média); null sem respostas. */
  umux: { score: number; answered: number } | null
  /** Parcela que respondeu "Faria muita falta" (teste de Sean Ellis). */
  pmf: { share: number; answered: number } | null
}

export function geralIndices(form: FeedbackFormDef, all: FeedbackRow[]): GeralIndices {
  const rows = countable(form, all)
  const npsValues = rows.map(r => r.answers.nps).filter((v): v is number => typeof v === 'number')
  const promoters = npsValues.filter(v => v >= 9).length
  const detractors = npsValues.filter(v => v <= 6).length
  const nps = npsValues.length
    ? { score: Math.round(((promoters - detractors) / npsValues.length) * 100), promoters, passives: npsValues.length - promoters - detractors, detractors, answered: npsValues.length }
    : null

  // UMUX-Lite: (item1 − 1 + item2 − 1) / 12 × 100, só com os dois itens respondidos.
  const umuxScores = rows.flatMap(r => {
    const a = r.answers.umux_atende, f = r.answers.umux_facil
    return typeof a === 'number' && typeof f === 'number' ? [((a - 1) + (f - 1)) / 12 * 100] : []
  })
  const umuxMean = mean(umuxScores)
  const umux = umuxMean === null ? null : { score: round1(umuxMean), answered: umuxScores.length }

  const pmfAnswers = rows.map(r => r.answers.sem_spacenode).filter((v): v is string => typeof v === 'string')
  const pmf = pmfAnswers.length ? { share: pmfAnswers.filter(v => v === 'muita').length / pmfAnswers.length, answered: pmfAnswers.length } : null

  return { nps, umux, pmf }
}

// ── Check-in do projeto: projetos, aprovação de primeira e a evolução ─────────
export type CheckinWeek = { week: string; checkins: number; facilidade: number | null; fidelidade: number | null; coerencia: number | null }
export type CheckinIndices = {
  projects: number
  delivered: number
  /** Entre os entregues que o cliente já viu: parcela aprovada de primeira. */
  approvedFirst: { share: number; answered: number } | null
  /** Uma linha por semana (segunda-feira, horário de Brasília), da mais nova à mais antiga. */
  weeks: CheckinWeek[]
}

const spDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(iso))

/** Segunda-feira (AAAA-MM-DD) da semana do envio, no horário de Brasília. */
export function weekOf(iso: string): string {
  const [y, m, d] = spDay(iso).split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  const back = (date.getUTCDay() + 6) % 7 // segunda = 0
  date.setUTCDate(date.getUTCDate() - back)
  return date.toISOString().slice(0, 10)
}

export const projectKey = (row: FeedbackRow): string | null => {
  const p = row.answers.projeto as ProjectAnswer | undefined
  if (row.folder_id) return `f:${row.folder_id}`
  return p?.name ? `${row.user_id}:${p.name.trim().toLowerCase()}` : null
}

export function checkinIndices(form: FeedbackFormDef, all: FeedbackRow[]): CheckinIndices {
  const rows = countable(form, all)
  const projects = new Set(rows.map(projectKey).filter(Boolean)).size
  const delivered = rows.filter(r => r.answers.fase === 'entregue').length
  const seen = rows.map(r => r.answers.cliente).filter((v): v is string => typeof v === 'string' && v !== 'nao-viu')
  const approvedFirst = seen.length ? { share: seen.filter(v => v === 'aprovou').length / seen.length, answered: seen.length } : null

  const byWeek = new Map<string, FeedbackRow[]>()
  for (const r of rows) {
    const w = weekOf(r.created_at)
    byWeek.set(w, [...(byWeek.get(w) ?? []), r])
  }
  const weeks = [...byWeek.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([week, list]) => ({
      week,
      checkins: list.length,
      facilidade: meanOf(list, 'facilidade').mean,
      fidelidade: meanOf(list, 'fidelidade').mean,
      coerencia: meanOf(list, 'coerencia').mean,
    }))

  return { projects, delivered, approvedFirst, weeks }
}

// ── Texto corrido e CSV ───────────────────────────────────────────────────────
/** Uma resposta em texto corrido, para o painel e o CSV. */
export function formatAnswer(form: FeedbackFormDef, question: Question, answers: FeedbackAnswers): string {
  const value = answers[question.id]
  if (value === undefined) return ''
  const other = answers[otherKey(question.id)]
  const withOther = (id: string) =>
    id === OTHER && typeof other === 'string' && other ? `${optionLabel(question, id)}: ${other}` : optionLabel(question, id)

  switch (question.kind) {
    case 'single': return typeof value === 'string' ? withOther(value) : ''
    case 'multi': return Array.isArray(value) ? value.map(withOther).join('; ') : ''
    case 'scale': return typeof value === 'number' ? String(value) : ''
    case 'text': return typeof value === 'string' ? value : ''
    case 'project': {
      const p = value as ProjectAnswer
      return p && typeof p === 'object' ? `${p.name || 'Pasta sem nome'}${p.folderId ? ' (pasta do Histórico)' : ''}` : ''
    }
    case 'grid': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return ''
      const from = questionIn(form, question.from)
      return Object.entries(value as Record<string, Record<string, number>>)
        .map(([toolId, scores]) => {
          const parts = question.dims.filter(d => typeof scores[d.id] === 'number').map(d => `${d.label.toLowerCase()} ${scores[d.id]}`)
          return `${from ? optionLabel(from, toolId) : toolId} (${parts.join(', ')})`
        })
        .join('; ')
    }
  }
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v)
  // Fórmula em planilha começa com = + - @: prefixo com apóstrofo para abrir como texto.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export type CsvPerson = { name: string | null; email: string | null }

/** CSV de uma ficha: uma linha por envio (internas marcadas), vírgula, UTF-8 com BOM. */
export function feedbackCsv(
  form: FeedbackFormDef,
  rows: FeedbackRow[],
  people: Record<string, CsvPerson>,
  teams: Record<string, string> = {},
): string {
  const questions = questionsOf(form)
  const head = ['enviada_em', 'nome', 'email', 'equipe', 'interna', 'plano', 'imagens_total', 'imagens_30d',
    'dias_do_periodo', 'imagens_da_pasta_no_periodo', 'versao_ficha', ...questions.map(q => q.id)]
  const lines = rows.filter(r => r.form === form.id).map(r => [
    r.created_at,
    people[r.user_id]?.name ?? '',
    people[r.user_id]?.email ?? '',
    r.workspace_id ? teams[r.workspace_id] ?? r.workspace_id : '',
    r.internal ? 'sim' : 'não',
    r.context?.plan ?? '',
    r.context?.renders_total ?? '',
    r.context?.renders_30d ?? '',
    r.context?.period_days ?? '',
    r.context?.folder_images_period ?? '',
    r.form_version,
    ...questions.map(q => formatAnswer(form, q, r.answers)),
  ].map(csvCell).join(','))
  return String.fromCharCode(0xfeff) + [head.join(','), ...lines].join('\r\n') + '\r\n'
}
