import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { ASAAS_CHECKOUT_ENABLED, ASAAS_MONTHLY_ENABLED } from '@/lib/asaas/flags'
import { isAsaasConfigured } from '@/lib/asaas/client'
import { resolveAsaasProduct, type AsaasProductError } from '@/lib/asaas/checkout'
import { findLiveSubscription } from '@/lib/asaas/monthly'
import { firstDueDate } from '@/lib/asaas/subscriptions'
import { openAsaasCheckout } from '@/lib/asaas/open-checkout'

export const dynamic = 'force-dynamic'

// Checkout hospedado do Asaas (docs/ASAAS-MIGRACAO.md):
//  • Fase 1: plano ANUAL e packs de nodes extras, no Pix ou no cartão (anual
//    em até 12x);
//  • Fase 2: o plano MENSAL no cartão, pelo checkout recorrente, atrás de
//    NEXT_PUBLIC_ASAAS_MONTHLY_ENABLED. Desligada, o mensal continua em
//    /api/stripe/checkout.
//
// Devolve `{ url }` como a rota do Stripe, então a tela só troca o endpoint.
// Quem credita é o webhook (/api/asaas/webhook), pela tabela asaas_checkouts
// gravada aqui: a cobrança paga traz o id do checkout em `checkoutSession`.

/** Página da assinatura mensal do Asaas: trocar cartão ou plano, cancelar. */
const SUBSCRIPTION_PAGE = '/app/billing/assinatura'

/**
 * A assinatura do Stripe ainda vai renovar, e até quando está paga?
 * renews: ativa e renovando; false = já cancelada ou marcada para acabar no
 * fim do período. paidUntil: o fim do período pago, quando há. null = o
 * Stripe não respondeu (na dúvida, não abre o checkout).
 */
async function stripeRenewal(subscriptionId: string): Promise<{ renews: boolean; paidUntil: Date | null } | null> {
  try {
    const sub = await new Stripe(process.env.STRIPE_SECRET_KEY!).subscriptions.retrieve(subscriptionId)
    const live = ['active', 'trialing', 'past_due', 'unpaid', 'incomplete'].includes(sub.status)
    const periodEnd = sub.items.data[0]?.current_period_end ?? 0
    const end = live ? Math.min(periodEnd, sub.cancel_at ?? Infinity) : 0
    return {
      renews:    live && !sub.cancel_at_period_end && !sub.cancel_at,
      paidUntil: end > 0 ? new Date(end * 1000) : null,
    }
  } catch (err) {
    if (err instanceof Stripe.errors.StripeError && err.code === 'resource_missing') return { renews: false, paidUntil: null }
    console.error('[asaas checkout] falha ao consultar a assinatura do Stripe:', err)
    return null
  }
}

const PRODUCT_ERRORS: Record<AsaasProductError, string> = {
  type:  'type inválido',
  plan:  'plano inválido',
  cycle: 'Pelo Asaas, só o plano anual. O mensal é assinado pelo cartão na opção mensal.',
  pack:  'pack de Nodes extras inválido',
}

const retry = () => NextResponse.json({ error: 'Tente novamente em instantes.' }, { status: 503 })

export async function POST(req: NextRequest) {
  if (!ASAAS_CHECKOUT_ENABLED || !isAsaasConfigured()) {
    return NextResponse.json({ error: 'Esta forma de pagamento está indisponível no momento.' }, { status: 503 })
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Payload inválido' }, { status: 400 })
  }

  const resolved = resolveAsaasProduct(body, { monthly: ASAAS_MONTHLY_ENABLED })
  if ('error' in resolved) {
    return NextResponse.json({ error: PRODUCT_ERRORS[resolved.error] }, { status: 400 })
  }
  const { product } = resolved
  const monthly = product.type === 'plan' && product.billing === 'monthly'

  const admin = createAdminClient()
  const { data: profile, error: profileErr } = await admin
    .from('profiles')
    .select('plan, stripe_subscription_id, asaas_customer_id')
    .eq('id', user.id)
    .single()
  if (profileErr || !profile) {
    console.error('[asaas checkout] profile não encontrado:', profileErr)
    return NextResponse.json({ error: 'Conta não encontrada' }, { status: 500 })
  }

  let nextDueDate: string | undefined
  if (product.type === 'plan') {
    // Um anual por conta; e nada de pagar o mensal e o anual juntos.
    const { data: active, error: activeErr } = await admin
      .from('asaas_contracts')
      .select('id')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .limit(1)
    if (activeErr) {
      console.error('[asaas checkout] checagem de contrato falhou:', activeErr)
      return NextResponse.json({ error: 'Tente novamente em instantes.' }, { status: 500 })
    }
    if ((active?.length ?? 0) > 0) {
      return NextResponse.json(
        { error: 'Você já tem um plano anual ativo. Para trocar de plano, fale com o suporte.' },
        { status: 409 }
      )
    }

    // O mensal do Asaas (Fase 2). Sem a tabela, antes da migration, não há.
    const live = await findLiveSubscription(admin, user.id)
    if (live.error) return retry()
    if (live.row) {
      if (monthly) {
        return NextResponse.json(
          {
            error:  'Você já assina o plano mensal. Para trocar de plano ou de cartão, use a página da sua assinatura.',
            manage: SUBSCRIPTION_PAGE,
          },
          { status: 409 }
        )
      }
      // Do mensal do Asaas para o anual: como no Stripe, só com a renovação
      // já cancelada. O mês pago vale até o fim e não há cobrança nova.
      if (live.row.status !== 'canceling') {
        return NextResponse.json(
          {
            error:
              'Você assina o plano mensal. Para passar para o anual, cancele a renovação na ' +
              'página da sua assinatura e volte aqui: o mês já pago continua valendo até o fim.',
            manage: SUBSCRIPTION_PAGE,
          },
          { status: 409 }
        )
      }
    }

    // Assinante do mensal no Stripe: liberado só quando a renovação já está
    // desligada. O mês pago vale até o fim e o Stripe não cobra de novo.
    //  • anual: o webhook do Stripe sabe que o Asaas manda no plano
    //    (hasActiveAsaasContract);
    //  • mensal: a 1ª cobrança do Asaas vence no fim do período do Stripe.
    let paidUntil: Date | null = null
    if (profile.stripe_subscription_id) {
      const renewal = await stripeRenewal(profile.stripe_subscription_id)
      if (renewal === null) return retry()
      if (renewal.renews) {
        return NextResponse.json(
          {
            error: monthly
              ? 'Você já tem uma assinatura ativa. Para trocar de plano, use "Gerenciar assinatura".'
              : 'Você assina o plano mensal. Para passar para o anual, desligue a renovação ' +
                'em "Gerenciar assinatura" e volte aqui: o mês já pago continua valendo até o fim.',
          },
          { status: 409 }
        )
      }
      paidUntil = renewal.paidUntil
    }
    if (monthly) nextDueDate = firstDueDate(new Date(), paidUntil)
  } else if (!profile.plan || profile.plan === 'free') {
    // Mesma regra do Stripe: extras são para quem tem plano pago.
    return NextResponse.json(
      { error: 'Nodes extras disponíveis para assinantes — assine um plano para comprar.' },
      { status: 403 }
    )
  }

  const opened = await openAsaasCheckout({
    req,
    admin,
    userId:       user.id,
    userMetadata: user.user_metadata,
    customerId:   profile.asaas_customer_id ?? null,
    product,
    nextDueDate,
  })
  if (!opened.ok) return NextResponse.json({ error: opened.error }, { status: opened.status })
  return NextResponse.json({ url: opened.url })
}
