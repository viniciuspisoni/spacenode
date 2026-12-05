// Abre um checkout hospedado do Asaas e grava a linha em asaas_checkouts.
// Usado pela tela de planos (/api/asaas/checkout) e pela página da assinatura
// (/api/asaas/subscription: trocar cartão, trocar plano, reativar).
//
// O cartão é digitado na página do Asaas: nada de número de cartão passa por
// aqui. Quem credita é o webhook, pela linha gravada aqui.

import 'server-only'
import type { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { identityFromRequest, trackServerEvent } from '@/lib/analytics/server'
import { attributionToStripeMetadata, marketingConsentSnapshot } from '@/lib/analytics/stripe-metadata'
import { signupAttributionFromMetadata } from '@/lib/analytics/signup-attribution'
import { CONSENT_COOKIE } from '@/lib/analytics/consent'
import { AsaasApiError, asaasRequest, type AsaasCheckoutCreated } from './client'
import {
  buildCheckoutBody,
  productMaxInstallments,
  productValueCents,
  type AsaasProduct,
} from './checkout'
import { ASAAS_ITEM_IMAGE_BASE64 } from './item-image'

export interface OpenCheckoutInput {
  req:          NextRequest
  admin:        SupabaseClient
  userId:       string
  userMetadata: Record<string, unknown> | null | undefined
  customerId:   string | null
  product:      AsaasProduct
  /** Só no mensal: vencimento da 1ª cobrança (AAAA-MM-DD). */
  nextDueDate?: string
  /** Só no mensal: a assinatura que esta troca substitui. */
  replacesSubscriptionId?: string
  /** Para onde o Asaas devolve o cliente. Padrão: /app/billing. */
  returnPath?:  string
}

export type OpenCheckoutResult =
  | { ok: true; url: string; checkoutId: string }
  | { ok: false; status: number; error: string }

export async function openAsaasCheckout(input: OpenCheckoutInput): Promise<OpenCheckoutResult> {
  const { req, admin, product } = input
  const monthly = product.type === 'plan' && product.billing === 'monthly'

  // Atribuição: mesmo formato do metadata do Stripe, guardado na linha do
  // checkout, porque o webhook não tem o request do visitante.
  const requestIdentity = identityFromRequest(req)
  const fromAccount = signupAttributionFromMetadata(input.userMetadata)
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
      userId:      input.userId,
      appUrl:      process.env.NEXT_PUBLIC_APP_URL,
      imageBase64: ASAAS_ITEM_IMAGE_BASE64,
      customerId,
      nextDueDate: input.nextDueDate,
      returnPath:  input.returnPath,
    }))

  let checkout: AsaasCheckoutCreated
  try {
    try {
      checkout = await create(input.customerId)
    } catch (err) {
      // Cliente gravado que o Asaas não aceita mais (apagado, ou sem o
      // endereço que o checkout exige): abre sem ele, e a página pede os dados.
      if (!(err instanceof AsaasApiError) || err.status !== 400 || !input.customerId) throw err
      console.warn('[asaas checkout] cliente recusado, abrindo sem ele:', err.message)
      checkout = await create(null)
    }
  } catch (err) {
    console.error('[asaas checkout] criação do checkout falhou:', err instanceof Error ? err.message : err)
    return { ok: false, status: 502, error: 'Não foi possível abrir o pagamento. Tente novamente.' }
  }

  const row: Record<string, unknown> = {
    id:               checkout.id,
    user_id:          input.userId,
    product_type:     product.type,
    plan_id:          product.type === 'plan' ? product.plan.id : null,
    billing_cycle:    product.type === 'plan' ? product.billing : null,
    pack_size:        product.type === 'extra' ? product.pack.id : null,
    value_cents:      productValueCents(product),
    max_installments: productMaxInstallments(product),
    link:             checkout.link,
    attribution,
  }
  // Colunas da Fase 2 só no mensal: o anual e os packs gravam igual à Fase 1
  // mesmo antes da migration 20261204120000.
  if (monthly) {
    row.first_due_date = input.nextDueDate ?? null
    row.replaces_subscription_id = input.replacesSubscriptionId ?? null
  }
  const { error: insertErr } = await admin.from('asaas_checkouts').insert(row)
  if (insertErr) {
    // Sem a linha, um pagamento feito nesse checkout não teria dono. Melhor
    // não mandar o cliente pagar: ele tenta de novo e abre outro checkout.
    console.error('[asaas checkout] gravação do checkout falhou:', insertErr)
    return { ok: false, status: 500, error: 'Não foi possível abrir o pagamento. Tente novamente.' }
  }

  await trackServerEvent(admin, {
    event:       'checkout_started',
    userId:      input.userId,
    req,
    anonymousId: identity.anonymousId,
    attribution: identity.attribution,
    planId:      product.type === 'plan' ? product.plan.id : null,
    page:        input.returnPath ?? '/app/billing',
    dedupeKey:   `checkout:${checkout.id}`,
    props: {
      provider:      'asaas',
      product_type:  product.type,
      billing_cycle: product.type === 'plan' ? product.billing : null,
      pack_size:     product.type === 'extra' ? product.pack.id : null,
      replaces:      input.replacesSubscriptionId ? true : null,
    },
  })

  return { ok: true, url: checkout.link, checkoutId: checkout.id }
}
