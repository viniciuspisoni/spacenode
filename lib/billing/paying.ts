// ── Conta pagante de verdade ─────────────────────────────────────────────────
//
// "Pagante" é quem tem assinatura ativa, nunca quem só tem `profiles.plan`
// diferente de free: cortesias, parcerias e a conta do dono têm plano pago sem
// pagar nada. As duas fontes de pagamento:
//   1. Stripe: `profiles.stripe_subscription_id` preenchido com plano pago. O
//      webhook apaga o id quando a assinatura termina (start_nodes_grace).
//   2. Asaas (#383): contrato em `asaas_contracts` com status 'active' e
//      `ends_at` no futuro (anual no Pix ou em 12x).
//
// Em escritório quem paga é o dono do workspace ativo (a "bolsa"); um membro
// conta como pagante quando o dono paga.
//
// Leitura resiliente: tabela ausente ou erro de consulta = não pagante.

import type { SupabaseClient } from '@supabase/supabase-js'
import { isPaidPlanId } from '@/lib/plans'
import { getPayerId } from '@/lib/workspaces/context'

async function hasStripeSubscription(admin: SupabaseClient, userId: string): Promise<boolean> {
  const { data, error } = await admin
    .from('profiles')
    .select('plan, stripe_subscription_id')
    .eq('id', userId)
    .maybeSingle()
  if (error || !data) return false
  const row = data as { plan?: unknown; stripe_subscription_id?: unknown }
  return typeof row.stripe_subscription_id === 'string' && row.stripe_subscription_id.length > 0 && isPaidPlanId(row.plan)
}

async function hasAsaasContract(admin: SupabaseClient, userId: string, now: Date): Promise<boolean> {
  const { data, error } = await admin
    .from('asaas_contracts')
    .select('id')
    .eq('user_id', userId)
    .eq('status', 'active')
    .gt('ends_at', now.toISOString())
    .limit(1)
  if (error || !data) return false
  return data.length > 0
}

/** A conta que paga os nodes deste usuário tem assinatura ou contrato ativo? */
export async function isPayingAccount(
  admin: SupabaseClient,
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  try {
    const payerId = (await getPayerId(admin, userId)) ?? userId
    const [stripe, asaas] = await Promise.all([
      hasStripeSubscription(admin, payerId),
      hasAsaasContract(admin, payerId, now),
    ])
    return stripe || asaas
  } catch {
    return false
  }
}
