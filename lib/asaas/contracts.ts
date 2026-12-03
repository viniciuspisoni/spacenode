// Regras puras do contrato anual e dos eventos do Asaas (sem rede, sem banco).
//
// O anual pago pelo Asaas, à vista ou em 12x, vira um contrato de 12 meses:
//  • mês 0: creditado pelo webhook, na confirmação do pagamento;
//  • meses 1 a 11: creditados pelo cron annual-nodes no aniversário mensal,
//    com a mesma conta do anual do Stripe (dueAnnualMonths);
//  • fim: o cron encerra o contrato e abre a janela de 90 dias do saldo.
//
// No 12x as 12 parcelas nascem CONFIRMED juntas (sandbox, 30/11/2026), então
// a confirmação de cada parcela não serve de sinal mensal. Qualquer parcela
// paga ativa o contrato; as outras 11 caem na mesma chave e não somam nada.

import type { AsaasPaymentStatus } from './client'

/** Status de cobrança com dinheiro garantido. Pix pago chega como RECEIVED;
 *  cartão, como CONFIRMED (e RECEIVED 32 dias depois, quando cai na conta). */
export const PAID_STATUSES: readonly AsaasPaymentStatus[] = ['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH']

export function isPaidStatus(status: string | null | undefined): boolean {
  return PAID_STATUSES.includes(status as AsaasPaymentStatus)
}

export type AsaasEventKind = 'paid' | 'refund' | 'chargeback' | 'checkout' | 'failed' | 'subscription' | 'ignore'

/** O que fazer com cada evento do webhook. O resto é ignorado (200). */
export function classifyAsaasEvent(event: string): AsaasEventKind {
  switch (event) {
    case 'PAYMENT_CONFIRMED':
    case 'PAYMENT_RECEIVED':
      return 'paid'
    case 'PAYMENT_REFUNDED':
    case 'PAYMENT_PARTIALLY_REFUNDED':
      return 'refund'
    case 'PAYMENT_CHARGEBACK_REQUESTED':
    case 'PAYMENT_CHARGEBACK_DISPUTE':
      return 'chargeback'
    case 'CHECKOUT_PAID':
    case 'CHECKOUT_CANCELED':
    case 'CHECKOUT_EXPIRED':
      return 'checkout'
    // Fase 2 (mensal): cobrança que não passou abre a régua; os eventos da
    // assinatura registram o nascimento e o fim dela.
    case 'PAYMENT_OVERDUE':
    case 'PAYMENT_CREDIT_CARD_CAPTURE_REFUSED':
    case 'PAYMENT_REPROVED_BY_RISK_ANALYSIS':
      return 'failed'
    case 'SUBSCRIPTION_CREATED':
    case 'SUBSCRIPTION_DELETED':
    case 'SUBSCRIPTION_INACTIVATED':
      return 'subscription'
    default:
      return 'ignore'
  }
}

/** Estado da linha em asaas_checkouts para um evento de checkout. */
export function checkoutStatusFor(event: string): 'paid' | 'canceled' | 'expired' | null {
  if (event === 'CHECKOUT_PAID') return 'paid'
  if (event === 'CHECKOUT_CANCELED') return 'canceled'
  if (event === 'CHECKOUT_EXPIRED') return 'expired'
  return null
}

/**
 * Período do contrato: do pagamento até o mesmo dia do ano seguinte, em UTC.
 * 29/02 vira 28/02 no ano seguinte (o último dia do mês), como no Stripe.
 */
export function contractPeriod(start: Date): { startsAt: Date; endsAt: Date } {
  const end = new Date(start)
  end.setUTCDate(1)
  end.setUTCFullYear(start.getUTCFullYear() + 1)
  end.setUTCMonth(start.getUTCMonth())
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate()
  end.setUTCDate(Math.min(start.getUTCDate(), lastDay))
  return { startsAt: new Date(start), endsAt: end }
}

// ── Chaves de idempotência (node_ledger.stripe_event_id / lumen_packs) ────
// Todas começam com "asaas:" para nunca colidir com as do Stripe.

/** Mês 0 (ativação) e meses 1 a 11 (cron) do contrato anual. */
export function annualMonthKey(checkoutId: string, month: number): string {
  return `${annualGrantPrefix(checkoutId)}${month}`
}

/** Começo comum das chaves de todos os meses de um contrato: é por ele que o
 *  estorno acha o que o contrato creditou. */
export function annualGrantPrefix(checkoutId: string): string {
  return `asaas:annual:${checkoutId}:`
}

/** Estorno ou chargeback do anual: a retirada dos nodes do contrato. */
export function annualRevokeKey(checkoutId: string): string {
  return `asaas:revoke:${checkoutId}`
}

/** Pack de nodes extras: um checkout, um pack. */
export function packKey(checkoutId: string): string {
  return `asaas:${checkoutId}`
}

/** Prêmio do indicador: um por contrato. */
export function referralKey(checkoutId: string): string {
  return `asaas:${checkoutId}`
}
