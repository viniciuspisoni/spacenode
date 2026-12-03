import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { identityFromRequest, trackServerEvent } from '@/lib/analytics/server'
import { attributionToStripeMetadata, marketingConsentSnapshot } from '@/lib/analytics/stripe-metadata'
import { signupAttributionFromMetadata } from '@/lib/analytics/signup-attribution'
import { CONSENT_COOKIE } from '@/lib/analytics/consent'
import {
  ANNUAL_BILLING_ENABLED,
  isPaidPlanId,
  isSellablePlanId,
  getPlanById,
  getStripePriceId,
  matchesPublishedPrice,
  type PaidPlanId,
  type BillingCycle,
} from '@/lib/plans'
import {
  isExtraPackSize,
  getExtraPackById,
  getExtraPackStripePriceId,
  type ExtraPackSize,
} from '@/lib/extra-nodes'
import { isLaunchOfferOpen } from '@/lib/launch-offer'
import {
  isPixEnabled,
  isPixRejectedError,
  paymentMethodTypes,
  pixAllowedForCycle,
  pixMandateOptions,
  PIX_EXPIRES_AFTER_SECONDS,
} from '@/lib/stripe/pix'

export const dynamic = 'force-dynamic'

/** `resume` = checkout aberto sozinho pelo billing depois do cadastro (intenção
 *  capturada no CTA da landing). Só contexto de funil; não muda a cobrança. */
interface PlanCheckoutBody  { type: 'plan';  id: PaidPlanId;    billing: BillingCycle; resume?: boolean }
/** 'lumen' é o nome legado de Nodes extras — aceito por compatibilidade
 *  com abas abertas antes do deploy da unificação (2026-08-31). */
interface ExtraCheckoutBody { type: 'extra' | 'lumen'; id: ExtraPackSize }
type CheckoutBody = PlanCheckoutBody | ExtraCheckoutBody

// IDs gravados no profile podem ficar órfãos (ex.: objetos de modo teste após
// a virada pra live) — validar antes de reusar evita "No such customer" → 500.
// Só `resource_missing` conta como órfão: um erro transitório do Stripe não
// pode desligar a guarda anti-cobrança-dupla nem derrubar o reuso do customer
// em silêncio — relançado, vira 500 e o usuário tenta de novo.
function isResourceMissing(err: unknown): boolean {
  return err instanceof Stripe.errors.StripeError && err.code === 'resource_missing'
}

async function customerExists(stripe: Stripe, id: string): Promise<boolean> {
  try {
    const customer = await stripe.customers.retrieve(id)
    return !(customer as Stripe.DeletedCustomer).deleted
  } catch (err) {
    if (isResourceMissing(err)) return false
    throw err
  }
}

async function hasActiveSubscription(stripe: Stripe, id: string): Promise<boolean> {
  try {
    const sub = await stripe.subscriptions.retrieve(id)
    return sub.status !== 'canceled' && sub.status !== 'incomplete_expired'
  } catch (err) {
    if (isResourceMissing(err)) return false
    throw err
  }
}

/**
 * A oferta de lançamento é de PRIMEIRA assinatura. Sem essa checagem, um
 * usuário poderia assinar com 50%, cancelar e reassinar com 50% de novo
 * indefinidamente.
 *
 * Sem customer no Stripe = nunca comprou nada = elegível. Com customer,
 * `status: 'all'` inclui canceladas — é o que fecha a brecha.
 */
async function isFirstSubscription(stripe: Stripe, customerId: string | null): Promise<boolean> {
  if (!customerId) return true
  const subs = await stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 1 })
  return subs.data.length === 0
}

export async function POST(req: NextRequest) {
  const stripe   = new Stripe(process.env.STRIPE_SECRET_KEY!)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
  }

  let body: Partial<CheckoutBody>
  try {
    body = (await req.json()) as Partial<CheckoutBody>
  } catch {
    return NextResponse.json({ error: 'Payload inválido' }, { status: 400 })
  }

  if (body.type !== 'plan' && body.type !== 'extra' && body.type !== 'lumen') {
    return NextResponse.json({ error: 'type inválido' }, { status: 400 })
  }

  // Reutiliza customer existente se já houver — evita criar duplicate-customer
  // no Stripe quando o user faz uma segunda compra.
  const { data: profile } = await supabase
    .from('profiles')
    .select('plan, stripe_customer_id, stripe_subscription_id')
    .eq('id', user.id)
    .single()

  const reusableCustomerId =
    profile?.stripe_customer_id && (await customerExists(stripe, profile.stripe_customer_id))
      ? profile.stripe_customer_id
      : null

  const customerArgs: Pick<
    Stripe.Checkout.SessionCreateParams,
    'customer' | 'customer_email'
  > = reusableCustomerId
    ? { customer: reusableCustomerId }
    : { customer_email: user.email ?? undefined }

  const successBase = `${process.env.NEXT_PUBLIC_APP_URL}/app/billing`

  // ── Plano (assinatura) ──────────────────────────────────────────────────
  if (body.type === 'plan') {
    if (!isPaidPlanId(body.id)) {
      return NextResponse.json({ error: 'plano inválido' }, { status: 400 })
    }
    // Plano legado (Office): sem NOVAS assinaturas — a UI não oferece, e o
    // servidor barra payload direto. Assinantes existentes seguem renovando
    // normalmente via webhook (findPlanByStripePriceId cobre o catálogo todo).
    if (!isSellablePlanId(body.id)) {
      return NextResponse.json(
        {
          error:
            'O plano Office foi aposentado e não aceita novas assinaturas. ' +
            'Precisa de mais volume? Fale com o suporte.',
        },
        { status: 400 }
      )
    }
    if (body.billing !== 'monthly' && body.billing !== 'annual') {
      return NextResponse.json({ error: 'billing inválido' }, { status: 400 })
    }
    if (body.billing === 'annual' && !ANNUAL_BILLING_ENABLED) {
      return NextResponse.json(
        { error: 'O ciclo anual está temporariamente indisponível — assine o plano mensal.' },
        { status: 400 }
      )
    }
    // Uma assinatura por conta: sem guarda, um segundo checkout criaria uma
    // segunda assinatura no Stripe e o usuário pagaria os dois planos.
    // O ID persistido chega via webhook (pode atrasar), então quando há
    // customer reusável a fonte de verdade é o próprio Stripe.
    let alreadySubscribed =
      Boolean(profile?.stripe_subscription_id) &&
      (await hasActiveSubscription(stripe, profile!.stripe_subscription_id!))
    if (!alreadySubscribed && reusableCustomerId) {
      const subs = await stripe.subscriptions.list({
        customer: reusableCustomerId,
        status:   'active',
        limit:    1,
      })
      alreadySubscribed = subs.data.length > 0
    }
    // Contrato anual pago pelo Asaas também conta como assinatura ativa.
    // (Sem a tabela, antes da migration 20261203120000, não há contrato.)
    if (!alreadySubscribed) {
      const { data: asaasActive } = await createAdminClient()
        .from('asaas_contracts')
        .select('id')
        .eq('user_id', user.id)
        .eq('status', 'active')
        .limit(1)
      alreadySubscribed = (asaasActive?.length ?? 0) > 0
    }
    // E o mensal do Asaas (Fase 2), inclusive o que espera a 1ª cobrança.
    // (Sem a tabela, antes da migration 20261204120000, não há mensal.)
    if (!alreadySubscribed) {
      const { data: asaasMonthly } = await createAdminClient()
        .from('asaas_subscriptions')
        .select('id')
        .eq('user_id', user.id)
        .in('status', ['pending', 'active', 'past_due', 'canceling'])
        .limit(1)
      alreadySubscribed = (asaasMonthly?.length ?? 0) > 0
    }
    if (alreadySubscribed) {
      return NextResponse.json(
        {
          error:
            'Você já tem uma assinatura ativa. Pra trocar de plano sem cobrança ' +
            'duplicada, fale com o suporte — o ajuste é feito na hora.',
        },
        { status: 409 }
      )
    }
    const plan    = getPlanById(body.id)!
    const priceId = getStripePriceId(plan.id, body.billing)
    if (!priceId) {
      console.error('[checkout] missing Stripe price id for', plan.id, body.billing)
      return NextResponse.json({ error: 'Configuração indisponível' }, { status: 500 })
    }

    const configuredPrice = await stripe.prices.retrieve(priceId)
    if (!matchesPublishedPrice(configuredPrice, plan, body.billing)) {
      console.error('[checkout] preço Stripe diverge da tabela publicada', plan.id, body.billing)
      return NextResponse.json({ error: 'Este plano está em atualização. Tente novamente em instantes.' }, { status: 503 })
    }

    // ── Oferta de lançamento: 50% na primeira mensalidade ────────────────
    // Entra via `discounts` (e não `allow_promotion_codes`): o desconto é
    // automático e o cliente não digita código nenhum. Os dois campos são
    // mutuamente exclusivos no Stripe — não dá pra ter os dois na mesma session.
    // Só no mensal: "primeiro mês" não significa nada num plano anual.
    const launchCouponId = process.env.STRIPE_LAUNCH_COUPON_ID
    const offerEligible =
      body.billing === 'monthly' &&
      isLaunchOfferOpen() &&
      (await isFirstSubscription(stripe, reusableCustomerId))

    if (offerEligible && !launchCouponId) {
      // Config incompleta: a UI está anunciando 50% e o Stripe vai cobrar
      // cheio. Não bloqueia a venda (o cliente ainda vê o valor real na tela
      // do Stripe antes de pagar), mas precisa gritar no log.
      console.error(
        '[checkout] oferta de lançamento aberta mas STRIPE_LAUNCH_COUPON_ID ' +
        'não está definido — cobrando preço cheio'
      )
    }
    const applyOffer = offerEligible && Boolean(launchCouponId)

    // Fixado fora do closure: dentro dele o TS perde o narrowing de `body`.
    const billingCycle: BillingCycle = body.billing
    const resumed = body.resume === true

    // Identidade anônima, campanha e consentimento viajam no metadata da
    // session (e da assinatura, por causa do Pix): é o único jeito de o
    // webhook gravar `subscription_started` com a mesma origem do cadastro e
    // de um adapter server-side saber se pode enviar a compra. Só
    // identificadores e parâmetros de campanha — nada pessoal.
    // Cookie (último toque) primeiro; sem ele — compra num navegador que não
    // viu o anúncio — vale a origem que o cadastro gravou na conta.
    const requestIdentity = identityFromRequest(req)
    const fromAccount = signupAttributionFromMetadata(user.user_metadata)
    const identity = {
      anonymousId: requestIdentity.anonymousId ?? fromAccount.anonymousId,
      attribution: requestIdentity.attribution ?? fromAccount.attribution,
    }
    const attributionMeta = attributionToStripeMetadata({
      anonymousId: identity.anonymousId,
      fbc: req.cookies.get('_fbc')?.value,
      fbp: req.cookies.get('_fbp')?.value,
      attribution: identity.attribution,
      consent: marketingConsentSnapshot(req.cookies.get(CONSENT_COOKIE)?.value),
    })

    // ── Pix Automático: teto do mandato ─────────────────────────────────
    // O valor que o cliente autoriza no app do banco precisa cobrir o que o
    // Stripe vai cobrar de fato. Quem manda nisso é o Price, não o catálogo:
    // se os dois divergirem, é o Price que é cobrado e um mandato calculado
    // pelo catálogo faria TODA renovação falhar meses depois, em silêncio.
    // Por isso o valor vem do Stripe, com o catálogo só como plano B.
    const usePixMandate = isPixEnabled() && pixAllowedForCycle(billingCycle)
    let mandateAmount = plan.monthlyPrice * 100
    if (usePixMandate) {
      try {
        const price = await stripe.prices.retrieve(priceId)
        if (price.unit_amount && price.unit_amount !== mandateAmount) {
          console.error(
            `[checkout] preço do catálogo (${mandateAmount}) diverge do Stripe ` +
            `(${price.unit_amount}) em ${plan.id}/${billingCycle} — mandato Pix ` +
            'usando o valor do Stripe'
          )
        }
        mandateAmount = price.unit_amount ?? mandateAmount
      } catch (err) {
        console.error('[checkout] falha ao ler o price p/ mandato Pix:', err)
      }
    }

    const buildSession = (withOffer: boolean, withPix: boolean) =>
      stripe.checkout.sessions.create({
        ...customerArgs,
        payment_method_types: paymentMethodTypes(withPix),
        line_items:           [{ price: priceId, quantity: 1 }],
        mode:                 'subscription',
        ...(withOffer ? { discounts: [{ coupon: launchCouponId! }] } : {}),
        ...(withPix ? { payment_method_options: { pix: pixMandateOptions(mandateAmount) } } : {}),
        success_url:          `${successBase}?success=true&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url:           `${successBase}?canceled=true`,
        metadata: {
          user_id:       user.id,
          product_type:  'plan',
          plan_id:       plan.id,
          billing_cycle: billingCycle,
          nodes_to_add:  String(plan.nodes),
          launch_offer:  withOffer ? 'applied' : 'none',
          ...attributionMeta,
        },
        // Espelhado na assinatura porque a ativação por Pix acontece em
        // `invoice.paid` (subscription_create), e a Invoice não carrega o
        // metadata da session. Sem isso, o webhook dependeria de o
        // checkout.session.completed ter chegado antes — uma corrida.
        subscription_data: {
          metadata: {
            user_id:      user.id,
            plan_id:      plan.id,
            nodes_to_add: String(plan.nodes),
            ...attributionMeta,
          },
        },
      })

    // Degradação em cascata: cada rede desliga UM opcional e tenta de novo.
    //
    //  • Pix: se não estiver ativado no Dashboard (ou o Pix Automático não
    //    liberado), o Stripe recusa a session INTEIRA — inclusive para quem ia
    //    pagar no cartão. Um erro de configuração viraria outage de vendas.
    //  • Cupom: existe por MODO no Stripe (teste ≠ live) e a env pode apontar
    //    para um que ainda não foi criado.
    //
    // Nos dois casos vender degradado é melhor que não vender, e o log grita.
    // O cliente vê o valor e os meios de pagamento reais na tela do Stripe
    // antes de confirmar qualquer coisa.
    let session: Stripe.Checkout.Session | undefined
    let offerApplied = applyOffer
    let pixApplied   = usePixMandate

    for (let attempt = 0; attempt < 3 && !session; attempt++) {
      try {
        session = await buildSession(offerApplied, pixApplied)
      } catch (err) {
        if (pixApplied && isPixRejectedError(err)) {
          console.error(
            '[checkout] Stripe recusou `pix` — ative Pix e Pix Automático no ' +
            'Dashboard deste modo. Seguindo só no cartão.'
          )
          pixApplied = false
          continue
        }
        if (offerApplied && isResourceMissing(err)) {
          console.error(
            `[checkout] cupom "${launchCouponId}" não existe neste modo do Stripe — ` +
            'vendendo a preço cheio. Confira se o cupom foi criado em live.'
          )
          offerApplied = false
          continue
        }
        throw err
      }
    }
    if (!session) {
      // Inalcançável: 3 tentativas cobrem as 2 degradações possíveis e
      // qualquer outro erro é relançado acima.
      throw new Error('[checkout] session não criada após degradações')
    }

    // Funil first-party (best-effort — nunca lança). Mesma identidade que foi
    // ao metadata do Stripe (cookie ou origem gravada na conta): liga este
    // checkout ao cadastro e à visita. Idempotente pela session.
    await trackServerEvent(createAdminClient(), {
      event: 'checkout_started',
      userId: user.id,
      req,
      anonymousId: identity.anonymousId,
      attribution: identity.attribution,
      planId: plan.id,
      page: '/app/billing',
      dedupeKey: `checkout:${session.id}`,
      props: {
        billing_cycle: billingCycle,
        launch_offer: offerApplied,
        pix_offered: pixApplied,
        resume: resumed,
      },
    })

    return NextResponse.json({ url: session.url })
  }

  // ── Nodes extras (pagamento avulso, sem validade) ───────────────────────
  if (!isExtraPackSize(body.id)) {
    return NextResponse.json({ error: 'pack de Nodes extras inválido' }, { status: 400 })
  }
  // Qualquer plano PAGO compra extras (Starter incluso desde 2026-08-31, com
  // a aposentadoria do Office — o caminho de volume extra ficou universal).
  if (!profile || profile.plan === 'free') {
    return NextResponse.json(
      { error: 'Nodes extras disponíveis para assinantes — assine um plano para comprar.' },
      { status: 403 }
    )
  }
  const pack    = getExtraPackById(body.id)!
  const priceId = getExtraPackStripePriceId(pack.id)
  if (!priceId) {
    console.error('[checkout] missing Stripe price id for extra pack', pack.id)
    return NextResponse.json({ error: 'Configuração indisponível' }, { status: 500 })
  }

  // Pix comum (QR de pagamento único). Mesma rede da assinatura: se o Stripe
  // recusar o tipo, refaz só no cartão em vez de derrubar a venda.
  const buildExtraSession = (withPix: boolean) =>
    stripe.checkout.sessions.create({
      ...customerArgs,
      payment_method_types: paymentMethodTypes(withPix),
      line_items:           [{ price: priceId, quantity: 1 }],
      mode:                 'payment',
      ...(withPix
        ? { payment_method_options: { pix: { expires_after_seconds: PIX_EXPIRES_AFTER_SECONDS } } }
        : {}),
      success_url:          `${successBase}?extra_success=true&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url:           `${successBase}?canceled=true`,
      metadata: {
        user_id:      user.id,
        product_type: 'extra',
        pack_size:    String(pack.id),
      },
    })

  let session: Stripe.Checkout.Session
  try {
    session = await buildExtraSession(isPixEnabled())
  } catch (err) {
    if (!isPixEnabled() || !isPixRejectedError(err)) throw err
    console.error(
      '[checkout] Stripe recusou `pix` no pack de Nodes extras — ative Pix no ' +
      'Dashboard deste modo. Seguindo só no cartão.'
    )
    session = await buildExtraSession(false)
  }
  return NextResponse.json({ url: session.url })
}
