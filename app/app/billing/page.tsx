import { redirect } from 'next/navigation'
import Stripe from 'stripe'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { ANNUAL_BILLING_ENABLED, isSellablePlanId, findPlanByStripePriceId, getStripePriceId, type BillingCycle } from '@/lib/plans'
import { BillingClient, type ExtraPackRow, type CheckoutNotice, type ResumeCheckout, type CurrentContract } from './BillingClient'
import { isPostResultBillingEntry, postResultBillingPlan } from '@/lib/onboarding/post-result'
import { ASAAS_CHECKOUT_ENABLED } from '@/lib/asaas/flags'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readAsaasMonthly, type AsaasMonthlyView } from '@/lib/asaas/subscription-view'

export const dynamic = 'force-dynamic'

type Props = {
  searchParams: Promise<{
    session_id?: string
    canceled?: string
    /** Retomada do checkout pós-cadastro (lib/analytics/attribution.ts →
     *  intentResumePath): `plan`, `billing` e `resume=1`. */
    plan?: string
    billing?: string
    resume?: string
    from?: string
    /** Volta do checkout do Asaas: ok, cancel ou expired. */
    asaas?: string
  }>
}

/** O anual é vendido pelo Asaas quando a flag está ligada, mesmo com o anual
 *  do Stripe pausado. */
const ANNUAL_ON_SALE = ANNUAL_BILLING_ENABLED || ASAAS_CHECKOUT_ENABLED

/**
 * Pedido de retomada do checkout, validado no servidor: só plano VENDÁVEL,
 * só para quem ainda está no free e paga a própria conta (membro de workspace
 * não assina). Qualquer coisa fora disso vira `null` e a página abre normal —
 * o pior caso de um parâmetro forjado é a pessoa ver a tela de planos.
 */
function resumeFrom(
  sp: { plan?: string; billing?: string; resume?: string; from?: string },
  planId: string,
  pooled: boolean,
): ResumeCheckout | null {
  if (isPostResultBillingEntry(sp)) return null
  if (sp.resume !== '1' || !isSellablePlanId(sp.plan)) return null
  if (planId !== 'free' || pooled) return null
  const billing: BillingCycle = sp.billing === 'annual' && ANNUAL_ON_SALE ? 'annual' : 'monthly'
  return { plan: sp.plan, billing }
}

/**
 * Traduz o desfecho do checkout que acabou de acontecer.
 *
 * Existe por causa do Pix: no cartão o cliente volta com o saldo já creditado,
 * mas no Pix a Checkout Session completa ANTES de o dinheiro entrar. Sem este
 * aviso, ele voltaria para uma página de saldo inalterado e concluiria que a
 * compra falhou — quando na verdade só falta o banco confirmar.
 */
async function readCheckoutNotice(
  sessionId: string | undefined,
  userId: string
): Promise<CheckoutNotice | null> {
  if (!sessionId) return null
  try {
    const stripe  = new Stripe(process.env.STRIPE_SECRET_KEY!)
    const session = await stripe.checkout.sessions.retrieve(sessionId)

    // O id vem da URL, então é do usuário. Sem esta checagem, um id chutado
    // (ou colado de outra conta) renderizaria um aviso sobre compra alheia.
    if (session.metadata?.user_id !== userId) return null

    if (session.payment_status === 'paid' || session.payment_status === 'no_payment_required') {
      return { kind: 'ok', message: 'Pagamento confirmado — seus nodes já estão no saldo acima.' }
    }
    const viaPix = session.payment_method_types?.includes('pix')
    return {
      kind: 'pending',
      message: viaPix
        ? 'Pagamento via Pix em processamento. Assim que o banco confirmar, ' +
          'os nodes entram no saldo automaticamente — normalmente em alguns ' +
          'minutos, sem precisar refazer nada.'
        : 'Pagamento em processamento. O saldo é atualizado assim que a ' +
          'confirmação chegar.',
    }
  } catch (err) {
    // Aviso é enfeite: id inválido ou Stripe fora do ar não pode derrubar a
    // página de cobrança, que é justamente onde o cliente vai conferir o saldo.
    console.warn('[billing] falha ao ler a session do checkout:', err)
    return null
  }
}

/**
 * Volta do checkout do Asaas (`?asaas=ok`). O Asaas não devolve o id do
 * checkout na URL, então vale o último checkout do usuário nas últimas 3 horas.
 * Pago = o webhook já creditou; pendente = o Pix ou o cartão ainda não
 * confirmou (o webhook costuma chegar em segundos).
 */
async function readAsaasNotice(
  admin: SupabaseClient,
  outcome: string | undefined,
  userId: string,
  monthly: AsaasMonthlyView | null = null,
): Promise<CheckoutNotice | null> {
  if (outcome !== 'ok') return null
  const since = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString()
  let data: { status: string; product_type: string; billing_cycle?: string | null } | null = null
  try {
    const res = await admin
      .from('asaas_checkouts')
      .select('status, product_type, billing_cycle')
      .eq('user_id', userId)
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (res.error) return null
    data = res.data
  } catch (err) {
    console.warn('[billing] falha ao ler o checkout do Asaas:', err)
    return null
  }
  if (!data) return null
  const isMonthly = data.product_type === 'plan' && data.billing_cycle === 'monthly'
  if (data.status === 'paid') {
    return {
      kind: 'ok',
      message: isMonthly
        ? 'Pagamento confirmado — sua assinatura mensal está ativa e os nodes do mês já estão no saldo.'
        : data.product_type === 'plan'
        ? 'Pagamento confirmado — seu plano anual está ativo e os nodes do 1º mês já estão no saldo.'
        : 'Pagamento confirmado — seus nodes já estão no saldo acima.',
    }
  }
  if (data.status !== 'pending') return null
  // Mensal com a 1ª cobrança marcada para depois (quem vem do Stripe com a
  // renovação desligada): nada a processar agora.
  if (isMonthly && monthly?.status === 'pending' && monthly.nextDueDate) {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
    if (monthly.nextDueDate > today) {
      const [y, m, d] = monthly.nextDueDate.split('-')
      return {
        kind: 'ok',
        message: `Assinatura mensal criada. A 1ª cobrança no cartão é em ${d}/${m}/${y}, quando o período já pago acabar.`,
      }
    }
  }
  return {
    kind: 'pending',
    message:
      'Pagamento em processamento. Assim que o banco confirmar, os nodes entram ' +
      'no saldo automaticamente — no Pix, normalmente em alguns segundos. ' +
      'Atualize a página em instantes.',
  }
}

/** Contrato anual pago pelo Asaas, se houver um ativo. */
async function readAsaasContract(admin: SupabaseClient, userId: string): Promise<CurrentContract | null> {
  // Como o contrato do Stripe: enfeite da tela. Erro (ou a tabela ainda não
  // existir, antes da migration) não pode derrubar a página de cobrança.
  let data: { value_cents: number; ends_at: string; installment_count: number } | null = null
  try {
    const res = await admin
      .from('asaas_contracts')
      .select('value_cents, ends_at, installment_count')
      .eq('user_id', userId)
      .eq('status', 'active')
      .order('ends_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (res.error) return null
    data = res.data
  } catch (err) {
    console.warn('[billing] falha ao ler o contrato do Asaas:', err)
    return null
  }
  if (!data) return null
  return {
    amount:        data.value_cents / 100,
    billing:       'annual',
    grandfathered: false,
    provider:      'asaas',
    endsAt:        data.ends_at,
    installments:  data.installment_count,
  }
}

/** O valor contratado vem da Stripe, e não da vitrine de novas assinaturas. */
async function readCurrentContract(subscriptionId: string | null | undefined): Promise<CurrentContract | null> {
  if (!subscriptionId) return null
  try {
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
    const sub = await stripe.subscriptions.retrieve(subscriptionId)
    if (!['active', 'past_due', 'trialing'].includes(sub.status) || sub.items.data.length !== 1) return null
    const item = sub.items.data[0]
    const match = findPlanByStripePriceId(item.price.id)
    if (!match || item.price.currency !== 'brl' || item.price.unit_amount === null) return null
    return {
      amount: item.price.unit_amount * (item.quantity ?? 1) / 100,
      billing: match.billing,
      grandfathered: item.price.id !== getStripePriceId(match.plan.id, match.billing),
      provider: 'stripe',
    }
  } catch (error) {
    console.warn('[billing] falha ao consultar o contrato atual:', error)
    return null
  }
}

export default async function BillingPage({ searchParams }: Props) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  // Plano/saldo/packs são da bolsa (dono do workspace) — é dela que as
  // gerações de toda a equipe debitam.
  const admin   = createAdminClient()
  const balance = await getPayerBalance(admin, user.id)

  // Packs de Nodes extras (tabela mantém o nome interno legado lumen_packs).
  // Ordenado por purchased_at — é a ordem em que o consumo os debita.
  const { data: extraRows } = await admin
    .from('lumen_packs')
    .select('id, pack_size, nodes_initial, nodes_remaining, purchased_at, expires_at, status, source_type')
    .eq('user_id', balance.payerId)
    .eq('status', 'active')
    .gt('expires_at', new Date().toISOString())
    .order('purchased_at', { ascending: true })

  // Elegibilidade à oferta de lançamento (só para anunciar — quem decide de
  // fato é o checkout, consultando o Stripe). Num usuário free, ter
  // `stripe_customer_id` significa que já assinou e cancelou: Nodes extras, a
  // outra via de compra, exigem Pro ou superior. Membro de workspace fica de
  // fora porque quem paga é o dono da bolsa.
  const { data: own } = await admin
    .from('profiles')
    .select('stripe_customer_id, stripe_subscription_id')
    .eq('id', user.id)
    .single()
  const offerEligible = !balance.pooled && balance.planId === 'free' && !own?.stripe_customer_id

  const sp = await searchParams
  // Mensal do Asaas (Fase 2): lido antes, porque o aviso de volta do checkout
  // depende dele.
  const asaasMonthly = balance.pooled ? null : await readAsaasMonthly(admin, user.id)
  const [stripeNotice, asaasNotice, stripeContract, asaasContract] = await Promise.all([
    readCheckoutNotice(sp.session_id, user.id),
    readAsaasNotice(admin, sp.asaas, user.id, asaasMonthly),
    balance.pooled ? Promise.resolve(null) : readCurrentContract(own?.stripe_subscription_id),
    balance.pooled ? Promise.resolve(null) : readAsaasContract(admin, user.id),
  ])
  const notice = stripeNotice ?? asaasNotice
  const monthlyContract: CurrentContract | null = asaasMonthly
    ? { amount: asaasMonthly.valueCents / 100, billing: 'monthly', grandfathered: false, provider: 'asaas' }
    : null
  const currentContract = stripeContract ?? asaasContract ?? monthlyContract
  const resume = resumeFrom(sp, balance.planId, balance.pooled)
  const asaasGaveUp = sp.asaas === 'cancel' || sp.asaas === 'expired'

  return (
    <BillingClient
      notice={notice}
      currentContract={currentContract}
      canceled={(sp.canceled === 'true' || asaasGaveUp) && balance.planId === 'free' && !balance.pooled}
      resume={resume}
      postResultPlan={postResultBillingPlan(sp, balance.planId === 'free' && !balance.pooled)}
      plan={balance.planId}
      balance={{
        plan:  balance.planBalance,
        extra: balance.extraBalance,
        total: balance.totalBalance,
      }}
      nodesExpireAt={balance.planNodesExpireAt}
      extras={(extraRows ?? []) as ExtraPackRow[]}
      pooled={balance.pooled}
      offerEligible={offerEligible}
    />
  )
}
