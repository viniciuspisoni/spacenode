// Validação da ficha beta: a mesma regra no navegador (para apontar o que falta)
// e na rota (que não confia no navegador). Pergunta desconhecida, opção fora da
// lista ou texto longo demais = ficha recusada; campo opcional vazio some.

import {
  BETA_FEEDBACK_QUESTIONS, OTHER, OTHER_MAX, otherKey, questionById,
  type BetaFeedbackAnswers, type GridAnswer, type Question,
} from './form'

export type ParseResult =
  | { ok: true; answers: BetaFeedbackAnswers }
  | { ok: false; error: string; field?: string }

const OTHER_KEYS = new Set(
  BETA_FEEDBACK_QUESTIONS
    .filter(q => 'options' in q && q.options.some(o => o.id === OTHER))
    .map(q => otherKey(q.id)),
)

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

/** Respondida = tem algo que conta. Texto em branco, lista vazia e grade vazia não contam. */
export function isAnswered(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === 'string') return value.trim().length > 0
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === 'number') return Number.isFinite(value)
  if (isPlainObject(value)) return Object.values(value).some(isAnswered)
  return false
}

function checkScale(q: Question & { min: number; max: number }, value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= q.min && value <= q.max ? value : null
}

function checkOne(q: Question, value: unknown, all: Record<string, unknown>): { value?: BetaFeedbackAnswers[string]; error?: string } {
  switch (q.kind) {
    case 'single': {
      if (typeof value !== 'string' || !q.options.some(o => o.id === value)) return { error: 'Opção inválida.' }
      return { value }
    }
    case 'multi': {
      if (!Array.isArray(value) || value.some(v => typeof v !== 'string')) return { error: 'Opção inválida.' }
      const ids = [...new Set(value as string[])]
      if (ids.some(id => !q.options.some(o => o.id === id))) return { error: 'Opção inválida.' }
      if (q.max && ids.length > q.max) return { error: `Escolha no máximo ${q.max}.` }
      if (q.exclusive && ids.includes(q.exclusive) && ids.length > 1) return { error: 'Essa opção não combina com as outras.' }
      // Ordem da ficha, não a ordem dos cliques: o painel compara respostas iguais.
      return { value: q.options.map(o => o.id).filter(id => ids.includes(id)) }
    }
    case 'scale': {
      const n = checkScale(q, value)
      return n === null ? { error: `Escolha de ${q.min} a ${q.max}.` } : { value: n }
    }
    case 'text': {
      if (typeof value !== 'string') return { error: 'Texto inválido.' }
      const text = value.trim()
      if (text.length > q.maxLength) return { error: `Use até ${q.maxLength} caracteres.` }
      return { value: text }
    }
    case 'grid': {
      if (!isPlainObject(value)) return { error: 'Notas inválidas.' }
      const chosen = all[q.from]
      const allowed = Array.isArray(chosen) ? chosen as string[] : []
      const out: GridAnswer = {}
      for (const [rowId, row] of Object.entries(value)) {
        if (!allowed.includes(rowId) || !isPlainObject(row)) return { error: 'Nota para uma ferramenta que não foi marcada.' }
        const clean: Record<string, number> = {}
        for (const [dimId, score] of Object.entries(row)) {
          if (!q.dims.some(d => d.id === dimId)) return { error: 'Notas inválidas.' }
          if (score === null || score === undefined) continue
          const n = checkScale(q, score)
          if (n === null) return { error: `As notas vão de ${q.min} a ${q.max}.` }
          clean[dimId] = n
        }
        if (Object.keys(clean).length) out[rowId] = clean
      }
      return { value: out }
    }
  }
}

/** Valida e limpa a ficha inteira. Devolve o primeiro problema, com o id da pergunta. */
export function parseBetaFeedback(raw: unknown): ParseResult {
  if (!isPlainObject(raw)) return { ok: false, error: 'Ficha inválida.' }

  for (const key of Object.keys(raw)) {
    if (!questionById(key) && !OTHER_KEYS.has(key)) return { ok: false, error: 'Ficha inválida.' }
  }

  const answers: BetaFeedbackAnswers = {}
  for (const q of BETA_FEEDBACK_QUESTIONS) {
    const value = raw[q.id]
    if (!isAnswered(value)) {
      if (q.required) return { ok: false, error: 'Responda esta pergunta.', field: q.id }
      continue
    }
    const checked = checkOne(q, value, raw)
    if (checked.error) return { ok: false, error: checked.error, field: q.id }
    if (checked.value !== undefined && isAnswered(checked.value)) answers[q.id] = checked.value
    else if (q.required) return { ok: false, error: 'Responda esta pergunta.', field: q.id }
  }

  for (const key of OTHER_KEYS) {
    const qid = key.slice(0, -(OTHER.length + 2))
    const value = raw[key]
    if (!isAnswered(value)) continue
    if (typeof value !== 'string') return { ok: false, error: 'Texto inválido.', field: qid }
    const picked = answers[qid]
    const selected = Array.isArray(picked) ? picked.includes(OTHER) : picked === OTHER
    if (!selected) continue // texto de "Outra" sem a opção marcada: ignora em silêncio
    const text = value.trim()
    if (text.length > OTHER_MAX) return { ok: false, error: `Use até ${OTHER_MAX} caracteres.`, field: qid }
    answers[key] = text
  }

  return { ok: true, answers }
}

/** Perguntas obrigatórias que ainda faltam, na ordem da ficha. */
export function missingRequired(answers: Record<string, unknown>): string[] {
  return BETA_FEEDBACK_QUESTIONS.filter(q => q.required && !isAnswered(answers[q.id])).map(q => q.id)
}
