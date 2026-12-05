// Regras puras do MENSAL pago pelo Asaas (Fase 2 de docs/ASAAS-MIGRACAO.md).
// Sem rede e sem banco: o webhook, o cron, as telas e os testes usam.
//
// Como o mensal funciona:
//  • o cliente assina pelo checkout recorrente do Asaas, só no cartão. O
//    Asaas cria uma assinatura e gera cada cobrança 40 dias antes do
//    vencimento; o cartão é cobrado no dia do vencimento;
//  • cada cobrança paga credita os nodes do mês uma vez só, pela chave
//    asaas:sub:<assinatura>:<dia do ciclo> (subscriptionCycleKey);
//  • cartão recusado ou cobrança vencida abre a NOSSA régua: o Asaas tenta
//    capturar só até 2 dias depois do vencimento e depois desiste. O plano
//    segue por DUNNING_GRACE_DAYS dias; sem pagamento, o cron apaga a
//    assinatura no Asaas e o plano volta ao free;
//  • cancelar apaga a assinatura no Asaas na hora (some a cobrança do mês
//    seguinte, que já existe) e o plano vale até o fim do período pago. Quem
//    encerra é o cron;
//  • trocar o cartão ou o plano é um checkout novo. A assinatura nova herda o
//    período pago e a 1ª cobrança dela cai no fim desse período. A antiga é
//    apagada quando a nova nasce. Mudar valor ou vencimento de uma assinatura
//    no cartão pediria a tokenização do Asaas, que o dono decidiu não pedir
//    (03/12/2026): a troca é sempre uma assinatura nova.

import type { AsaasPayment } from './client'

export type SubscriptionStatus =
  | 'pending'      // assinatura criada, nenhuma cobrança paga ainda
  | 'active'       // paga e renovando
  | 'past_due'     // cobrança recusada ou vencida, dentro do prazo da régua
  | 'canceling'    // renovação cancelada; o plano vale até o fim do período
  | 'ended'        // acabou (fim do período, régua ou o Asaas encerrou)
  | 'replaced'     // trocada por outra (cartão ou plano novo)
  | 'refunded'
  | 'chargeback'

/** Status em que a assinatura ainda conta: trava assinatura dupla e segura o
 *  plano. */
export const LIVE_SUBSCRIPTION_STATUSES: readonly SubscriptionStatus[] = ['pending', 'active', 'past_due', 'canceling']

export function isLiveSubscriptionStatus(status: string | null | undefined): boolean {
  return LIVE_SUBSCRIPTION_STATUSES.includes(status as SubscriptionStatus)
}

/** Dias que o plano segue depois do vencimento da cobrança que falhou. */
export const DUNNING_GRACE_DAYS = 7

/** O lembrete sai esta quantidade de dias antes do fim do prazo. */
export const DUNNING_REMINDER_DAYS_BEFORE = 2

const DAY_MS = 24 * 60 * 60 * 1000

// ── Datas ─────────────────────────────────────────────────────────────────
// O Asaas trabalha com datas (AAAA-MM-DD) no horário de Brasília. Brasília
// não tem horário de verão desde 2019: a meia-noite é sempre 03:00 UTC.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** Dia (AAAA-MM-DD) em Brasília. */
export function brasiliaDate(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d)
}

/** Meia-noite de um dia de Brasília. */
export function startOfBrasiliaDay(date: string): Date {
  return new Date(`${date}T00:00:00-03:00`)
}

/** Soma meses a um dia (AAAA-MM-DD). 31/01 + 1 mês = 28/02 ou 29/02. */
export function addMonthsToDate(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const first = new Date(Date.UTC(y, m - 1 + months, 1))
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  first.setUTCDate(Math.min(d, lastDay))
  return first.toISOString().slice(0, 10)
}

/** O dia do ciclo de uma cobrança do mensal: o vencimento original. */
export function cycleDate(payment: Pick<AsaasPayment, 'originalDueDate' | 'dueDate'>): string | null {
  const raw = payment.originalDueDate || payment.dueDate || ''
  const day = raw.slice(0, 10)
  return DATE_RE.test(day) ? day : null
}

/** O período que uma cobrança paga cobre: do dia do ciclo ao mesmo dia do
 *  mês seguinte. */
export function cyclePeriod(cycle: string): { start: Date; end: Date } {
  return { start: startOfBrasiliaDay(cycle), end: startOfBrasiliaDay(addMonthsToDate(cycle, 1)) }
}

/**
 * Vencimento da 1ª cobrança de um checkout do mensal.
 *  • Assinatura nova: hoje, e o cartão é cobrado na hora.
 *  • Quem ainda tem período pago (troca de cartão ou de plano, reativação, ou
 *    o Stripe que vai parar de renovar): o dia em que esse período acaba. Sem
 *    cobrança dupla e sem dia sem plano.
 */
export function firstDueDate(now: Date, paidUntil?: Date | string | null): string {
  const today = brasiliaDate(now)
  if (!paidUntil) return today
  const until = paidUntil instanceof Date ? paidUntil : new Date(paidUntil)
  if (!Number.isFinite(until.getTime())) return today
  const day = brasiliaDate(until)
  return day > today ? day : today
}

/** Até quando a régua segura o plano: DUNNING_GRACE_DAYS depois do vencimento. */
export function dunningDeadline(pastDueSince: Date | string): Date {
  const since = pastDueSince instanceof Date ? pastDueSince : new Date(pastDueSince)
  return new Date(since.getTime() + DUNNING_GRACE_DAYS * DAY_MS)
}

/** Já é dia do lembrete (e ainda não acabou o prazo)? */
export function isReminderDue(pastDueSince: Date | string, now: Date): boolean {
  const deadline = dunningDeadline(pastDueSince).getTime()
  return now.getTime() >= deadline - DUNNING_REMINDER_DAYS_BEFORE * DAY_MS && now.getTime() < deadline
}

// ── Chaves de idempotência (node_ledger.stripe_event_id e lumen_packs) ────
// "asaas:sub:" nunca colide com as do anual ("asaas:annual:") nem com as do
// Stripe. Uma por assinatura e ciclo: a confirmação do cartão (CONFIRMED) e
// o dinheiro na conta 32 dias depois (RECEIVED) caem na mesma chave.

export function subscriptionCycleKey(subscriptionId: string, cycle: string): string {
  return `asaas:sub:${subscriptionId}:${cycle}`
}

/** Estorno ou chargeback de uma cobrança do mensal: a retirada dos nodes. */
export function subscriptionRevokeKey(paymentId: string): string {
  return `asaas:sub-revoke:${paymentId}`
}

// ── Eventos ───────────────────────────────────────────────────────────────

/** Cobrança que não passou: abre a régua. */
export const PAYMENT_FAILED_EVENTS = [
  'PAYMENT_OVERDUE',
  'PAYMENT_CREDIT_CARD_CAPTURE_REFUSED',
  'PAYMENT_REPROVED_BY_RISK_ANALYSIS',
] as const

export type SubscriptionEventKind = 'created' | 'ended' | 'ignore'

export function classifySubscriptionEvent(event: string): SubscriptionEventKind {
  if (event === 'SUBSCRIPTION_CREATED') return 'created'
  if (event === 'SUBSCRIPTION_DELETED' || event === 'SUBSCRIPTION_INACTIVATED') return 'ended'
  return 'ignore'
}

// ── Rascunhos de e-mail da régua ──────────────────────────────────────────
// Nada aqui é enviado sozinho: o rascunho vai para asaas_billing_notices e o
// dono lê, ajusta se quiser e decide em /admin/cobranca.

export type NoticeStep = 'payment_failed' | 'reminder' | 'ended'

export interface NoticeInfo {
  name:        string | null
  planName:    string
  valueCents:  number
  /** Vencimento da cobrança que falhou (AAAA-MM-DD). */
  dueDate:     string
  /** Fim do prazo da régua. */
  deadline:    Date
  invoiceUrl:  string | null
  /** Página da assinatura no app. */
  manageUrl:   string
  /** Tela de planos, para voltar a assinar. */
  plansUrl:    string
}

function brl(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function dayLabel(date: Date | string): string {
  const d = typeof date === 'string' ? startOfBrasiliaDay(date) : date
  return d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
}

export function noticeDraft(step: NoticeStep, info: NoticeInfo): { subject: string; body: string } {
  const hello = info.name ? `Oi, ${info.name.split(' ')[0]}!` : 'Oi!'
  const value = `R$ ${brl(info.valueCents)}`
  const due = dayLabel(info.dueDate)
  const deadline = dayLabel(info.deadline)
  const sign = 'Qualquer dúvida, é só responder este e-mail ou chamar no WhatsApp.\n\nEquipe SpaceNode'
  const ways = [
    info.invoiceUrl ? `• pagar esta cobrança com outro cartão: ${info.invoiceUrl}` : null,
    `• ou trocar o cartão da assinatura no app: ${info.manageUrl}`,
  ].filter(Boolean).join('\n')

  if (step === 'payment_failed') {
    return {
      subject: 'Não conseguimos renovar sua assinatura da SpaceNode',
      body: [
        hello,
        `A cobrança de ${value} da sua assinatura ${info.planName}, com vencimento em ${due}, não foi aprovada no cartão.`,
        `Seu plano continua ativo até ${deadline}. Para manter a assinatura, você pode:\n${ways}`,
        `Se o pagamento não acontecer até ${deadline}, o plano volta para o gratuito.`,
        sign,
      ].join('\n\n'),
    }
  }
  if (step === 'reminder') {
    return {
      subject: 'Sua assinatura da SpaceNode termina em 2 dias',
      body: [
        hello,
        `A cobrança de ${value} da sua assinatura ${info.planName}, de ${due}, segue em aberto.`,
        `O plano fica ativo até ${deadline}. Para não perder a assinatura:\n${ways}`,
        sign,
      ].join('\n\n'),
    }
  }
  return {
    subject: 'Sua assinatura da SpaceNode foi encerrada',
    body: [
      hello,
      `Não recebemos o pagamento de ${value} da sua assinatura ${info.planName}, de ${due}, e o plano voltou para o gratuito.`,
      `Para assinar de novo, é só escolher um plano em ${info.plansUrl}.`,
      sign,
    ].join('\n\n'),
  }
}
