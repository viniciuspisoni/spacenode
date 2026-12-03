import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { trackServerEvent } from '@/lib/analytics/server'
import { attributionFromStripeMetadata } from '@/lib/analytics/stripe-metadata'
import { getInstallment, getPayment } from '@/lib/asaas/client'
import { isValidWebhookToken, parseAsaasEvent, processAsaasEvent } from '@/lib/asaas/webhook'
import { monthlyRuntime } from '@/lib/asaas/monthly-runtime'

export const dynamic = 'force-dynamic'

// Webhook do Asaas. Cadastrado no painel (ou pela API) com:
//  • URL: https://spacenode.app/api/asaas/webhook
//  • token: ASAAS_WEBHOOK_TOKEN (volta no header `asaas-access-token`)
//  • envio sequencial e os eventos PAYMENT_* e CHECKOUT_*; na Fase 2 (mensal),
//    também SUBSCRIPTION_CREATED, SUBSCRIPTION_DELETED e
//    SUBSCRIPTION_INACTIVATED
//
// O Asaas entrega "pelo menos uma vez" e pausa a fila depois de 15 falhas
// seguidas (os eventos ficam guardados por 14 dias). Por isso: 200 para tudo
// o que não é nosso ou já foi feito, 500 só quando vale reentregar (banco ou
// API fora). A lógica fica em lib/asaas/webhook.ts.

export async function POST(req: NextRequest) {
  if (!isValidWebhookToken(req.headers.get('asaas-access-token'), process.env.ASAAS_WEBHOOK_TOKEN)) {
    return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  }

  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return NextResponse.json({ error: 'Payload inválido' }, { status: 400 })
  }
  const evt = parseAsaasEvent(raw)
  if (!evt) return NextResponse.json({ error: 'Evento inválido' }, { status: 400 })

  const db = createAdminClient()

  // Primeira trava da entrega duplicada: o id do evento. Só um resumo vai
  // para o banco — o payload traz o token do cartão.
  const payment = (raw as { payment?: { status?: unknown; value?: unknown; billingType?: unknown; installmentNumber?: unknown } }).payment
  const { error: insertErr } = await db.from('asaas_webhook_events').upsert({
    id:          evt.id,
    event:       evt.event,
    payment_id:  evt.paymentId,
    checkout_id: evt.checkoutId,
    summary: payment ? {
      status:             typeof payment.status === 'string' ? payment.status : null,
      value:              typeof payment.value === 'number' ? payment.value : null,
      billing_type:       typeof payment.billingType === 'string' ? payment.billingType : null,
      installment_number: typeof payment.installmentNumber === 'number' ? payment.installmentNumber : null,
      subscription_id:    evt.subscriptionId ?? null,
    } : (evt.subscriptionId ? { subscription_id: evt.subscriptionId } : {}),
  }, { onConflict: 'id', ignoreDuplicates: true })
  if (insertErr) {
    console.error('[asaas webhook] registro do evento falhou:', insertErr)
    return NextResponse.json({ error: 'db' }, { status: 500 })
  }
  const { data: seen, error: seenErr } = await db
    .from('asaas_webhook_events')
    .select('processed_at')
    .eq('id', evt.id)
    .maybeSingle()
  if (seenErr) {
    console.error('[asaas webhook] leitura do evento falhou:', seenErr)
    return NextResponse.json({ error: 'db' }, { status: 500 })
  }
  if (seen?.processed_at) return NextResponse.json({ received: true, duplicate: true })

  const result = await processAsaasEvent({
    db,
    getPayment,
    getInstallment,
    monthly: monthlyRuntime(db),
    onSubscriptionStarted: async (info) => {
      const attr = attributionFromStripeMetadata(info.attribution)
      await trackServerEvent(db, {
        event:       'subscription_started',
        userId:      info.userId,
        anonymousId: attr.anonymousId,
        attribution: attr.attribution,
        consent:     attr.consent,
        fbc:         attr.fbc,
        fbp:         attr.fbp,
        planId:      info.planId,
        valueCents:  info.valueCents,
        dedupeKey:   `subscription:asaas:${info.checkoutId}`,
        props: {
          provider:      'asaas',
          billing_cycle: 'annual',
          installments:  info.installments,
          activated_via: 'asaas_webhook',
        },
      })
    },
  }, evt)

  if (!result.ok) return NextResponse.json({ error: result.note }, { status: 500 })

  await db.from('asaas_webhook_events')
    .update({ processed_at: new Date().toISOString() })
    .eq('id', evt.id)
  return NextResponse.json({ received: true, note: result.note })
}
