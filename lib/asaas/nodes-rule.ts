// Ponte entre o mensal do Asaas e a regra de nodes (lib/billing/nodes.ts).
//
// O mensal do Asaas chama as duas funções abaixo, e só elas, quando:
//  • uma assinatura termina (fim do período, régua, estorno): o prazo do
//    saldo do plano, gravado por start_nodes_grace;
//  • uma cobrança paga dá o prêmio ao indicador: a validade do pacote.
//
// HOJE (esta branch nasce da PR #383): a regra de setembro, 90 dias depois do
// fim, e o prêmio sem validade.
//
// DEPOIS DA PR #386 (regra de dezembro/2026), ao rebasear sobre a main, as
// duas funções passam a delegar para ela, sem mexer em mais nada:
//
//   import { packExpiryArgs, planNodesDeadline, referralNodesExpiry } from '@/lib/billing/nodes'
//   subscriptionEndDeadline → planNodesDeadline(startedAt, endedAt, now)
//   referralExpiryArgs      → packExpiryArgs(referralNodesExpiry(now))
//
// Toda assinatura mensal do Asaas começa depois da vigência (07/12/2026),
// então com a #386 o saldo do plano expira no fim da assinatura. O teste
// tests/asaas-monthly.test.ts ("regra de saldo no fim") diz o que muda.

import { graceDeadline } from '@/lib/billing/nodes'

/** Prazo do saldo do plano quando a assinatura mensal que começou em
 *  `startedAt` termina em `endedAt`. */
export function subscriptionEndDeadline(
  startedAt: Date | string | null | undefined,
  endedAt: Date | string | null | undefined,
  now: Date = new Date(),
): Date {
  void startedAt // a regra de setembro não olha o início; a de dezembro olha
  const end = endedAt ? new Date(endedAt) : null
  return graceDeadline(end && Number.isFinite(end.getTime()) ? end : null, now)
}

/** O 4º parâmetro de grant_referral_nodes (validade do prêmio), quando houver. */
export function referralExpiryArgs(now: Date = new Date()): { expires_at_input?: string } {
  void now
  return {}
}
