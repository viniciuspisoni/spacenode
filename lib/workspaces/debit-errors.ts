// Recusa do débito de nodes (consume_workspace_nodes).
//
// A função do banco levanta P0001 em dois casos:
//   - o saldo do pagador (dono do workspace) não cobre a geração;
//   - a cota mensal do membro estourou ('member_quota_exceeded', migration
//     20261203094659, diferencial do Studio). Nada é debitado do dono.
//
// As rotas tratavam todo P0001 como "Nodes insuficientes", e o membro ia
// procurar comprar nodes quando quem resolve é quem gerencia a equipe. Toda
// rota que debita passa o erro por aqui antes de responder.

export const MEMBER_QUOTA_CODE = 'member_quota_exceeded'

export const MEMBER_QUOTA_MESSAGE =
  'Sua cota de nodes deste mês na equipe acabou. Peça a quem gerencia a equipe para aumentar a sua cota.'

type DebitError = { code?: string | null; message?: string | null } | null | undefined

/** O débito foi recusado pela cota mensal do membro (e não por falta de saldo). */
export function isMemberQuotaError(err: DebitError): boolean {
  return !!err && err.code === 'P0001' && (err.message ?? '').includes(MEMBER_QUOTA_CODE)
}

/** Texto para o usuário quando o débito veio com P0001. */
export function debitRefusalMessage(err: DebitError, insufficientText: string): string {
  return isMemberQuotaError(err) ? MEMBER_QUOTA_MESSAGE : insufficientText
}

/** Código estável para o cliente: a cota do membro ou o código de saldo da rota. */
export function debitRefusalCode(err: DebitError, insufficientCode = 'insufficient_balance'): string {
  return isMemberQuotaError(err) ? MEMBER_QUOTA_CODE : insufficientCode
}

/**
 * Mensagem de um item que falhou dentro de um lote (Spaces): o gerador lança
 * `new Error(debitRefusalCode(err))`, e o lote responde com texto genérico —
 * menos quando a cota do membro acabou, que tem caminho próprio.
 */
export function batchFailureMessage(reason: unknown, fallback: string): string {
  return reason instanceof Error && reason.message === MEMBER_QUOTA_CODE ? MEMBER_QUOTA_MESSAGE : fallback
}
