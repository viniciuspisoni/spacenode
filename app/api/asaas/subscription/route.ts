import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isAsaasConfigured } from '@/lib/asaas/client'
import { resolveAsaasProduct } from '@/lib/asaas/checkout'
import { cancelSubscription, findLiveSubscription } from '@/lib/asaas/monthly'
import { monthlyDeps } from '@/lib/asaas/monthly-runtime'
import { firstDueDate, startOfBrasiliaDay } from '@/lib/asaas/subscriptions'
import { openAsaasCheckout } from '@/lib/asaas/open-checkout'

export const dynamic = 'force-dynamic'

// Ações da página da assinatura mensal do Asaas (/app/billing/assinatura),
// no lugar do portal do Stripe:
//  • { action: 'cancel' }: cancela a renovação. O plano vale até o fim do
//    período pago (lib/asaas/monthly.ts, cancelSubscription);
//  • { action: 'replace', planId? }: abre um checkout novo que SUBSTITUI a
//    assinatura atual. Serve para trocar o cartão, trocar de plano ou
//    reativar uma assinatura cancelada. A 1ª cobrança da nova vence no fim do
//    período já pago (ou hoje, se uma cobrança está em atraso); quando a nova
//    nasce, o webhook apaga a antiga no Asaas.
//
// A troca é sempre um checkout novo, por decisão do dono (03/12/2026): a
// tokenização do Asaas, que deixaria mudar o valor de uma assinatura
// existente, não será pedida. O cartão é digitado na página do Asaas, nunca
// aqui.
//
// As ações não dependem da flag do mensal: quem já assina precisa poder
// cancelar e trocar o cartão mesmo com a venda desligada.

const RETURN_PATH = '/app/billing/assinatura'

export async function POST(req: NextRequest) {
  if (!isAsaasConfigured()) {
    return NextResponse.json({ error: 'Indisponível no momento. Fale com o suporte.' }, { status: 503 })
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  let body: { action?: unknown; planId?: unknown }
  try {
    body = (await req.json()) ?? {}
  } catch {
    return NextResponse.json({ error: 'Payload inválido' }, { status: 400 })
  }

  const admin = createAdminClient()

  if (body.action === 'cancel') {
    const out = await cancelSubscription(monthlyDeps(admin), user.id)
    if (out.ok) return NextResponse.json({ status: out.status, endsAt: out.endsAt })
    if (out.code === 'none') return NextResponse.json({ error: 'Nenhuma assinatura mensal ativa.' }, { status: 404 })
    return NextResponse.json(
      { error: 'Não foi possível cancelar agora. Tente de novo em instantes.' },
      { status: out.code === 'api' ? 502 : 500 }
    )
  }

  if (body.action !== 'replace') {
    return NextResponse.json({ error: 'Ação inválida' }, { status: 400 })
  }

  const live = await findLiveSubscription(admin, user.id)
  if (live.error) return NextResponse.json({ error: 'Tente novamente em instantes.' }, { status: 503 })
  const row = live.row
  if (!row) return NextResponse.json({ error: 'Nenhuma assinatura mensal ativa.' }, { status: 404 })

  const planId = typeof body.planId === 'string' ? body.planId : row.plan_id
  const resolved = resolveAsaasProduct({ type: 'plan', id: planId, billing: 'monthly' }, { monthly: true })
  if ('error' in resolved) return NextResponse.json({ error: 'plano inválido' }, { status: 400 })

  // Até quando já está pago: o fim do período; antes da 1ª cobrança, o
  // vencimento marcado. Cobrança em atraso: a nova cobra hoje.
  const paidUntil =
    row.status === 'past_due' ? null
    : row.current_period_end ? row.current_period_end
    : row.next_due_date ? startOfBrasiliaDay(row.next_due_date)
    : null
  const nextDueDate = firstDueDate(new Date(), paidUntil)

  const { data: profile } = await admin
    .from('profiles')
    .select('asaas_customer_id')
    .eq('id', user.id)
    .maybeSingle()

  const opened = await openAsaasCheckout({
    req,
    admin,
    userId:                 user.id,
    userMetadata:           user.user_metadata,
    customerId:             (profile as { asaas_customer_id?: string | null } | null)?.asaas_customer_id ?? null,
    product:                resolved.product,
    nextDueDate,
    replacesSubscriptionId: row.id,
    returnPath:             RETURN_PATH,
  })
  if (!opened.ok) return NextResponse.json({ error: opened.error }, { status: opened.status })
  return NextResponse.json({ url: opened.url, nextDueDate })
}
