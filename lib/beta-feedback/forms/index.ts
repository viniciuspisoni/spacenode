// Registro das fichas do grupo beta. Ficha nova: crie o arquivo ao lado, some
// aqui e inclua o id no check da coluna beta_feedback.form (migration).

import type { FeedbackFormDef, FormId } from '../form'
import { GERAL_FORM } from './geral'
import { PROJETO_FORM } from './projeto'

export { GERAL_FORM, PROJETO_FORM }

export const FORMS: Record<FormId, FeedbackFormDef> = {
  geral: GERAL_FORM,
  projeto: PROJETO_FORM,
}

export const FORM_IDS = Object.keys(FORMS) as FormId[]

export const isFormId = (v: unknown): v is FormId => typeof v === 'string' && v in FORMS
