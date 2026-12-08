// Resumo das fichas beta para o painel /admin/beta. Funções puras: recebem as
// linhas já lidas do banco. Envio interno (equipe testando) fica fora dos números.

import {
  BETA_FEEDBACK_QUESTIONS, OTHER, otherKey, optionLabel, questionById,
  type BetaFeedbackAnswers, type GridQuestion, type Question,
} from './form'

export type FeedbackRow = {
  id: string
  user_id: string
  form_version: number
  answers: BetaFeedbackAnswers
  context: { plan?: string; renders_total?: number; renders_30d?: number } | null
  internal: boolean
  created_at: string
}

export type ChoiceCount = { id: string; label: string; count: number; share: number }

export type BetaSummary = {
  responses: number
  respondents: number
  /** NPS de −100 a 100; null sem respostas. */
  nps: { score: number; promoters: number; passives: number; detractors: number; answered: number } | null
  /** UMUX-Lite de 0 a 100 (média); null sem respostas. */
  umux: { score: number; answered: number } | null
  /** Parcela que respondeu "Faria muita falta" (teste de Sean Ellis). */
  pmf: { share: number; answered: number } | null
  choices: Record<string, { answered: number; counts: ChoiceCount[] }>
  tools: { id: string; label: string; n: number; means: Record<string, number | null> }[]
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const round1 = (n: number) => Math.round(n * 10) / 10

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

export function summarizeBetaFeedback(all: FeedbackRow[]): BetaSummary {
  const rows = all.filter(r => !r.internal)

  const npsValues = rows.map(r => r.answers.nps).filter((v): v is number => typeof v === 'number')
  const promoters = npsValues.filter(v => v >= 9).length
  const detractors = npsValues.filter(v => v <= 6).length
  const nps = npsValues.length
    ? {
      score: Math.round(((promoters - detractors) / npsValues.length) * 100),
      promoters, passives: npsValues.length - promoters - detractors, detractors, answered: npsValues.length,
    }
    : null

  // UMUX-Lite: (item1 − 1 + item2 − 1) / 12 × 100, só com os dois itens respondidos.
  const umuxScores = rows.flatMap(r => {
    const a = r.answers.umux_atende, f = r.answers.umux_facil
    return typeof a === 'number' && typeof f === 'number' ? [((a - 1) + (f - 1)) / 12 * 100] : []
  })
  const umuxMean = mean(umuxScores)
  const umux = umuxMean === null ? null : { score: round1(umuxMean), answered: umuxScores.length }

  const pmfAnswers = rows.map(r => r.answers.sem_spacenode).filter((v): v is string => typeof v === 'string')
  const pmf = pmfAnswers.length
    ? { share: pmfAnswers.filter(v => v === 'muita').length / pmfAnswers.length, answered: pmfAnswers.length }
    : null

  const choices: BetaSummary['choices'] = {}
  for (const q of BETA_FEEDBACK_QUESTIONS) {
    if (q.kind === 'single' || q.kind === 'multi') choices[q.id] = countChoices(q, rows)
  }

  const grid = questionById('notas') as GridQuestion | undefined
  const toolQuestion = grid ? questionById(grid.from) : undefined
  const tools: BetaSummary['tools'] = []
  if (grid && toolQuestion && 'options' in toolQuestion) {
    for (const tool of toolQuestion.options) {
      const scored = rows.map(r => (r.answers.notas as Record<string, Record<string, number>> | undefined)?.[tool.id]).filter(Boolean) as Record<string, number>[]
      const used = rows.filter(r => Array.isArray(r.answers[grid.from]) && (r.answers[grid.from] as string[]).includes(tool.id)).length
      if (!used) continue
      const means: Record<string, number | null> = {}
      for (const dim of grid.dims) {
        const m = mean(scored.map(s => s[dim.id]).filter((v): v is number => typeof v === 'number'))
        means[dim.id] = m === null ? null : round1(m)
      }
      tools.push({ id: tool.id, label: tool.label, n: used, means })
    }
    tools.sort((a, b) => b.n - a.n)
  }

  return {
    responses: rows.length,
    respondents: new Set(rows.map(r => r.user_id)).size,
    nps, umux, pmf, choices, tools,
  }
}

/** Uma resposta em texto corrido, para o painel e o CSV. */
export function formatAnswer(question: Question, answers: BetaFeedbackAnswers): string {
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
    case 'grid': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return ''
      const from = questionById(question.from)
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

/** CSV com uma linha por ficha (todas, internas marcadas), separador vírgula, UTF-8 com BOM. */
export function betaFeedbackCsv(rows: FeedbackRow[], people: Record<string, CsvPerson>): string {
  const head = ['enviada_em', 'nome', 'email', 'interna', 'plano', 'imagens_total', 'imagens_30d', 'versao_ficha',
    ...BETA_FEEDBACK_QUESTIONS.map(q => q.id)]
  const lines = rows.map(r => [
    r.created_at,
    people[r.user_id]?.name ?? '',
    people[r.user_id]?.email ?? '',
    r.internal ? 'sim' : 'não',
    r.context?.plan ?? '',
    r.context?.renders_total ?? '',
    r.context?.renders_30d ?? '',
    r.form_version,
    ...BETA_FEEDBACK_QUESTIONS.map(q => formatAnswer(q, r.answers)),
  ].map(csvCell).join(','))
  return String.fromCharCode(0xfeff) + [head.join(','), ...lines].join('\r\n') + '\r\n'
}
