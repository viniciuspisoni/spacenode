import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isAsaasConfigured, listSubscriptionPayments, type AsaasPayment } from '@/lib/asaas/client'
import { readAsaasMonthly } from '@/lib/asaas/subscription-view'
import { SubscriptionClient, type ChargeRow } from './SubscriptionClient'

export const dynamic = 'force-dynamic'

// Página da assinatura mensal do Asaas (Fase 2 de docs/ASAAS-MIGRACAO.md): no
// lugar do portal do Stripe para quem assina o mensal pelo Asaas. Mostra o
// status, o cartão (só bandeira e 4 últimos dígitos), as cobranças e as
// ações: cancelar a renovação, trocar o cartão ou o plano e reativar.
// As ações ficam em /api/asaas/subscription.

type Props = { searchParams: Promise<{ asaas?: string }> }

/** Quantas assinaturas anteriores (trocas de cartão ou de plano) entram no
 *  histórico de cobranças. */
const HISTORY_DEPTH = 3

const STATUS_LABEL: Record<string, string> = {
  PENDING:               'A vencer',
  AWAITING_RISK_ANALYSIS: 'Em análise',
  CONFIRMED:             'Paga',
  RECEIVED:              'Paga',
  RECEIVED_IN_CASH:      'Paga',
  OVERDUE:               'Em atraso',
  REFUNDED:              'Estornada',
  REFUND_REQUESTED:      'Estorno pedido',
  REFUND_IN_PROGRESS:    'Estorno em andamento',
  CHARGEBACK_REQUESTED:  'Contestada',
  CHARGEBACK_DISPUTE:    'Contestada',
}

function toCharge(p: AsaasPayment): ChargeRow {
  return {
    id:         p.id,
    dueDate:    p.originalDueDate ?? p.dueDate ?? null,
    value:      typeof p.value === 'number' ? p.value : null,
    status:     STATUS_LABEL[p.status] ?? p.status,
    overdue:    p.status === 'OVERDUE',
    invoiceUrl: p.invoiceUrl ?? null,
    receiptUrl: p.transactionReceiptUrl ?? null,
  }
}

/** Cobranças da assinatura atual e das que ela substituiu, da mais nova para
 *  a mais velha. Enfeite: a API fora do ar não derruba a página. */
async function readCharges(admin: ReturnType<typeof createAdminClient>, subscriptionId: string): Promise<ChargeRow[] | null> {
  if (!isAsaasConfigured()) return null
  const ids = [subscriptionId]
  let current = subscriptionId
  for (let i = 0; i < HISTORY_DEPTH; i++) {
    const { data } = await admin.from('asaas_subscriptions').select('replaces_subscription_id').eq('id', current).maybeSingle()
    const prev = (data as { replaces_subscription_id?: string | null } | null)?.replaces_subscription_id
    if (!prev) break
    ids.push(prev)
    current = prev
  }
  try {
    const lists = await Promise.all(ids.map((id) => listSubscriptionPayments(id, 12)))
    return lists.flat()
      .filter((p) => !p.deleted)
      .map(toCharge)
      .sort((a, b) => String(b.dueDate ?? '').localeCompare(String(a.dueDate ?? '')))
      .slice(0, 12)
  } catch (err) {
    console.warn('[assinatura] falha ao listar as cobranças:', err instanceof Error ? err.message : err)
    return null
  }
}

export default async function SubscriptionPage({ searchParams }: Props) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login?next=/app/billing/assinatura')

  const admin = createAdminClient()
  const sub = await readAsaasMonthly(admin, user.id)
  const charges = sub ? await readCharges(admin, sub.id) : null
  const sp = await searchParams

  return (
    <SubscriptionClient
      subscription={sub}
      charges={charges}
      returned={sp.asaas === 'ok'}
    />
  )
}
