import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { identityFromRequest, trackServerEvent } from '@/lib/analytics/server'
import { attributionToStripeMetadata, marketingConsentSnapshot } from '@/lib/analytics/stripe-metadata'
import { signupAttributionFromMetadata } from '@/lib/analytics/signup-attribution'
import { CONSENT_COOKIE } from '@/lib/analytics/consent'
import { ASAAS_CHECKOUT_ENABLED } from '@/lib/asaas/flags'
import { AsaasApiError, asaasRequest, isAsaasConfigured, type AsaasCheckoutCreated } from '@/lib/asaas/client'
import {
  buildCheckoutBody,
  productMaxInstallments,
  productValueCents,
  resolveAsaasProduct,
  type AsaasProductError,
} from '@/lib/asaas/checkout'
import { ASAAS_ITEM_IMAGE_BASE64 } from '@/lib/asaas/item-image'

export const dynamic = 'force-dynamic'

// Checkout hospedado do Asaas (Fase 1 de docs/ASAAS-MIGRACAO.md): plano
// ANUAL e packs de nodes extras, no Pix ou no cartão (anual em até 12x). O
// mensal continua em /api/stripe/checkout.
//
// Devolve `{ url }` como a rota do Stripe, então a tela só troca o endpoint.
// Quem credita é o webhook (/api/asaas/webhook), pela tabela asaas_checkouts
// gravada aqui: a cobrança paga traz o id do checkout em `checkoutSession`.

/**
 * A assinatura do Stripe ainda vai renovar? true = ativa e renovando;
 * false = já cancelada ou marcada para acabar no fim do período; null = o
 * Stripe não respondeu (na dúvida, não abre o checkout).
 */
async function stripeStillRenews(subscriptionId: string): Promise<boolean | null> {
  try {
    const sub = await new Stripe(process.env.STRIPE_SECRET_KEY!).subscriptions.retrieve(subscriptionId)
    const live = ['active', 'trialing', 'past_due', 'unpaid', 'incomplete'].includes(sub.status)
    return live && !sub.cancel_at_period_end && !sub.cancel_at
  } catch (err) {
    if (err instanceof Stripe.errors.StripeError && err.code === 'resource_missing') return false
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

  const resolved = resolveAsaasProduct(body)
  if ('error' in resolved) {
    return NextResponse.json({ error: PRODUCT_ERRORS[resolved.error] }, { status: 400 })
  }
  const { product } = resolved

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
    // Assinante do mensal no Stripe passando para o anual: liberado só quando
    // a renovação do mensal já está desligada. O mês pago vale até o fim e o
    // Stripe não cobra de novo; o webhook do Stripe sabe que o anual do Asaas
    // manda no plano (hasActiveAsaasContract).
    if (profile.stripe_subscription_id) {
      const renewing = await stripeStillRenews(profile.stripe_subscription_id)
      if (renewing === null) {
        return NextResponse.json({ error: 'Tente novamente em instantes.' }, { status: 503 })
      }
      if (renewing) {
        return NextResponse.json(
          {
            error:
              'Você assina o plano mensal. Para passar para o anual, desligue a renovação ' +
              'em "Gerenciar assinatura" e volte aqui: o mês já pago continua valendo até o fim.',
          },
          { status: 409 }
        )
      }
    }
  } else if (!profile.plan || profile.plan === 'free') {
    // Mesma regra do Stripe: extras são para quem tem plano pago.
    return NextResponse.json(
      { error: 'Nodes extras disponíveis para assinantes — assine um plano para comprar.' },
      { status: 403 }
    )
  }

  // Atribuição: mesmo formato do metadata do Stripe, guardado na linha do
  // checkout, porque o webhook não tem o request do visitante.
  const requestIdentity = identityFromRequest(req)
  const fromAccount = signupAttributionFromMetadata(user.user_metadata)
  const identity = {
    anonymousId: requestIdentity.anonymousId ?? fromAccount.anonymousId,
    attribution: requestIdentity.attribution ?? fromAccount.attribution,
  }
  const attribution = attributionToStripeMetadata({
    anonymousId: identity.anonymousId,
    fbc: req.cookies.get('_fbc')?.value,
    fbp: req.cookies.get('_fbp')?.value,
    attribution: identity.attribution,
    consent: marketingConsentSnapshot(req.cookies.get(CONSENT_COOKIE)?.value),
  })

  const create = (customerId: string | null) =>
    asaasRequest<AsaasCheckoutCreated>('POST', '/checkouts', buildCheckoutBody(product, {
      userId:      user.id,
      appUrl:      process.env.NEXT_PUBLIC_APP_URL,
      imageBase64: ASAAS_ITEM_IMAGE_BASE64,
      customerId,
    }))

  let checkout: AsaasCheckoutCreated
  try {
    try {
      checkout = await create(profile.asaas_customer_id ?? null)
    } catch (err) {
      // Cliente gravado que o Asaas não aceita mais (apagado, ou sem o
      // endereço que o checkout exige): abre sem ele, e a página pede os dados.
      if (!(err instanceof AsaasApiError) || err.status !== 400 || !profile.asaas_customer_id) throw err
      console.warn('[asaas checkout] cliente recusado, abrindo sem ele:', err.message)
      checkout = await create(null)
    }
  } catch (err) {
    console.error('[asaas checkout] criação do checkout falhou:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Não foi possível abrir o pagamento. Tente novamente.' }, { status: 502 })
  }

  const { error: insertErr } = await admin.from('asaas_checkouts').insert({
    id:               checkout.id,
    user_id:          user.id,
    product_type:     product.type,
    plan_id:          product.type === 'plan' ? product.plan.id : null,
    billing_cycle:    product.type === 'plan' ? product.billing : null,
    pack_size:        product.type === 'extra' ? product.pack.id : null,
    value_cents:      productValueCents(product),
    max_installments: productMaxInstallments(product),
    link:             checkout.link,
    attribution,
  })
  if (insertErr) {
    // Sem a linha, um pagamento feito nesse checkout não teria dono. Melhor
    // não mandar o cliente pagar: ele tenta de novo e abre outro checkout.
    console.error('[asaas checkout] gravação do checkout falhou:', insertErr)
    return NextResponse.json({ error: 'Não foi possível abrir o pagamento. Tente novamente.' }, { status: 500 })
  }

  await trackServerEvent(admin, {
    event:       'checkout_started',
    userId:      user.id,
    req,
    anonymousId: identity.anonymousId,
    attribution: identity.attribution,
    planId:      product.type === 'plan' ? product.plan.id : null,
    page:        '/app/billing',
    dedupeKey:   `checkout:${checkout.id}`,
    props: {
      provider:      'asaas',
      product_type:  product.type,
      billing_cycle: product.type === 'plan' ? product.billing : null,
      pack_size:     product.type === 'extra' ? product.pack.id : null,
    },
  })

  return NextResponse.json({ url: checkout.link })
}
