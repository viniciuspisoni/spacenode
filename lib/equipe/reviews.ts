// Equipe 3.0 · revisão e aprovação. Regras puras (client-safe).
//
// Fluxo: quem fez a imagem envia para revisão (com um recado opcional); dono ou
// admin aprova ou pede ajuste com comentário. O autor pode cancelar enquanto
// está aguardando. O gestor também aprova direto do mural, sem pedido.
// Uma rodada aberta por imagem (índice único no banco); cada rodada fica
// guardada, então o histórico de idas e vindas não se perde.

export type ReviewStatus = 'pending' | 'approved' | 'changes_requested' | 'cancelled'
export type ReviewAction = 'approve' | 'request_changes' | 'cancel'

export const REVIEW_NOTE_MAX = 500

export const REVIEW_STATUS_LABEL: Record<ReviewStatus, string> = {
  pending:           'Aguardando revisão',
  approved:          'Aprovada',
  changes_requested: 'Ajuste pedido',
  cancelled:         'Cancelada',
}

export function isReviewAction(v: unknown): v is ReviewAction {
  return v === 'approve' || v === 'request_changes' || v === 'cancel'
}

export function isReviewStatus(v: unknown): v is ReviewStatus {
  return v === 'pending' || v === 'approved' || v === 'changes_requested' || v === 'cancelled'
}

/** Quem pode o quê, numa rodada aberta. Decidida não muda mais. */
export function canActOnReview(
  action: ReviewAction,
  who: { isManager: boolean; isAuthor: boolean },
  status: ReviewStatus,
): boolean {
  if (status !== 'pending') return false
  if (action === 'cancel') return who.isAuthor
  return who.isManager
}

export function statusAfter(action: ReviewAction): ReviewStatus {
  return action === 'approve' ? 'approved' : action === 'request_changes' ? 'changes_requested' : 'cancelled'
}

/** Recado/comentário: espaços colapsados, até 500 caracteres; vazio = null. */
export function cleanNote(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, REVIEW_NOTE_MAX)
  return s || null
}

/** Pedir ajuste exige dizer o quê: sem comentário o membro não sabe o que mudar. */
export function noteRequired(action: ReviewAction): boolean {
  return action === 'request_changes'
}
