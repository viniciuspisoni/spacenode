// Leitura do mensal do Asaas para as telas (planos, página da assinatura e o
// aviso de cobrança em atraso no layout do app). Só leitura, pelo cliente de
// serviço que o servidor passa (sem 'server-only' aqui: a tela de planos é
// importada pelos testes, e lá o pacote não resolve).
//
// Como o contrato do Stripe na tela de planos: enfeite. Erro, ou a tabela
// ainda não existir (antes da migration 20261204120000), vira "sem
// assinatura" e nunca derruba a página.

import type { SupabaseClient } from '@supabase/supabase-js'
import { LIVE_SUBSCRIPTION_STATUSES, dunningDeadline, type SubscriptionStatus } from './subscriptions'

export interface AsaasMonthlyView {
  id:                string
  status:            SubscriptionStatus
  planId:            string
  valueCents:        number
  startedAt:         string | null
  currentPeriodEnd:  string | null
  /** Vencimento da 1ª cobrança (AAAA-MM-DD), enquanto ela não foi paga. */
  nextDueDate:       string | null
  pastDueSince:      string | null
  /** Até quando a régua segura o plano, quando há cobrança em atraso. */
  pastDueDeadline:   string | null
  pastDueInvoiceUrl: string | null
  cardLast4:         string | null
  cardBrand:         string | null
}

interface Row {
  id:                   string
  status:               SubscriptionStatus
  plan_id:              string
  value_cents:          number
  started_at:           string | null
  current_period_end:   string | null
  next_due_date:        string | null
  past_due_since:       string | null
  past_due_invoice_url: string | null
  card_last4:           string | null
  card_brand:           string | null
}

/** A assinatura mensal viva do usuário (pendente, ativa, em atraso ou
 *  cancelada valendo até o fim do período), ou null. */
export async function readAsaasMonthly(admin: SupabaseClient, userId: string): Promise<AsaasMonthlyView | null> {
  try {
    const { data, error } = await admin
      .from('asaas_subscriptions')
      .select('id, status, plan_id, value_cents, started_at, current_period_end, next_due_date, past_due_since, past_due_invoice_url, card_last4, card_brand')
      .eq('user_id', userId)
      .in('status', [...LIVE_SUBSCRIPTION_STATUSES])
      .limit(1)
      .maybeSingle()
    if (error || !data) return null
    const r = data as Row
    return {
      id:                r.id,
      status:            r.status,
      planId:            r.plan_id,
      valueCents:        r.value_cents,
      startedAt:         r.started_at,
      currentPeriodEnd:  r.current_period_end,
      nextDueDate:       r.next_due_date,
      pastDueSince:      r.past_due_since,
      pastDueDeadline:   r.status === 'past_due' && r.past_due_since ? dunningDeadline(r.past_due_since).toISOString() : null,
      pastDueInvoiceUrl: r.past_due_invoice_url,
      cardLast4:         r.card_last4,
      cardBrand:         r.card_brand,
    }
  } catch (err) {
    console.warn('[asaas mensal] falha ao ler a assinatura:', err instanceof Error ? err.message : err)
    return null
  }
}
