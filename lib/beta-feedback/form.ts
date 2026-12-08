// Fichas do grupo beta: tipos e regras comuns.
//
// Cada ficha é um FeedbackFormDef em forms/ (geral.ts, projeto.ts) e fica
// registrada em forms/index.ts. A página /app/feedback/<ficha> desenha a partir
// dela, a rota valida contra ela (parse.ts) e o painel /admin/beta resume com
// os mesmos rótulos. Mudou uma pergunta de forma que a resposta antiga deixe de
// comparar com a nova? Suba a `version` da ficha: cada resposta guarda a versão.

export type FormId = 'geral' | 'projeto'

export type Option = { id: string; label: string }

type Base = {
  id: string
  label: string
  hint?: string
  required?: boolean
}

export type SingleQuestion = Base & { kind: 'single'; options: Option[] }
export type MultiQuestion = Base & {
  kind: 'multi'
  options: Option[]
  /** Limite de marcações (ex.: "até três"). */
  max?: number
  /** Opção que exclui as outras ("Não travei em nada"). */
  exclusive?: string
}
export type ScaleQuestion = Base & {
  kind: 'scale'
  min: number
  max: number
  minLabel: string
  maxLabel: string
}
export type TextQuestion = Base & {
  kind: 'text'
  placeholder?: string
  maxLength: number
  rows?: number
}
/** Notas por ferramenta: uma linha para cada ferramenta marcada em `from`. */
export type GridQuestion = Base & {
  kind: 'grid'
  from: string
  dims: { id: string; label: string; hint: string }[]
  min: number
  max: number
}
/** O projeto do check-in: uma pasta do Histórico ou um nome digitado. */
export type ProjectQuestion = Base & { kind: 'project' }

export type Question = SingleQuestion | MultiQuestion | ScaleQuestion | TextQuestion | GridQuestion | ProjectQuestion

export type Section = {
  id: string
  title: string
  lead: string
  /** Seção que só aparece quando a resposta de `question` é uma de `in`. */
  when?: { question: string; in: string[] }
  questions: Question[]
}

export type FeedbackFormDef = {
  id: FormId
  version: number
  /** Nome curto (painel, lista de fichas). */
  name: string
  /** Uma linha para a lista de fichas. */
  summary: string
  minutes: number
  eyebrow: string
  title: string
  subtitle: string
  lead: string
  thanks: { title: string; subtitle: string; lead: string; again: string }
  sections: Section[]
}

/** Opção que abre um campo de texto curto ("Outra", "Outra coisa"). */
export const OTHER = 'outro'
export const OTHER_MAX = 200
export const otherKey = (questionId: string) => `${questionId}__${OTHER}`

export const PROJECT_NAME_MAX = 80

export const AGREE = { min: 1, max: 7, minLabel: 'Discordo totalmente', maxLabel: 'Concordo totalmente' }

export const questionsOf = (form: FeedbackFormDef): Question[] => form.sections.flatMap(s => s.questions)

export const questionIn = (form: FeedbackFormDef, id: string): Question | undefined =>
  questionsOf(form).find(q => q.id === id)

export const optionLabel = (question: Question, optionId: string): string =>
  ('options' in question ? question.options.find(o => o.id === optionId)?.label : undefined) ?? optionId

/** A seção aparece? Sem `when`, sempre. */
export function sectionVisible(section: Section, answers: Record<string, unknown>): boolean {
  if (!section.when) return true
  const value = answers[section.when.question]
  const picked = Array.isArray(value) ? value : [value]
  return picked.some(v => typeof v === 'string' && section.when!.in.includes(v))
}

/** Perguntas à vista: seção visível e, na grade, pelo menos uma linha para avaliar. */
export function visibleQuestions(form: FeedbackFormDef, answers: Record<string, unknown>): Question[] {
  return form.sections
    .filter(s => sectionVisible(s, answers))
    .flatMap(s => s.questions)
    .filter(q => q.kind !== 'grid' || (Array.isArray(answers[q.from]) && (answers[q.from] as unknown[]).length > 0))
}

/** Respostas como a rota guarda: id da pergunta → valor. Texto de "Outra" vai em otherKey(id). */
export type GridAnswer = Record<string, Record<string, number>>
export type ProjectAnswer = { folderId: string | null; name: string }
export type AnswerValue = string | string[] | number | GridAnswer | ProjectAnswer
export type FeedbackAnswers = Record<string, AnswerValue>
