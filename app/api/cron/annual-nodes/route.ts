import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createAdminClient } from '@/lib/supabase/admin'
import { isAuthorizedCron } from '@/lib/cron-auth'
import { replenishAnnualNodes } from '@/lib/billing/annual'
import { replenishAsaasContracts } from '@/lib/asaas/annual'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Recarga mensal do anual: Stripe e Asaas, independentes. A falha de um não
// impede o outro; o 500 sai se qualquer um falhou, e a próxima hora recupera
// (as duas recargas são idempotentes).
export async function GET(req: NextRequest) {
  if (!isAuthorizedCron(req)) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  const db = createAdminClient()

  const [stripe, asaas] = await Promise.allSettled([
    replenishAnnualNodes(new Stripe(process.env.STRIPE_SECRET_KEY!), db),
    replenishAsaasContracts(db),
  ])
  if (stripe.status === 'rejected') console.error('[cron/annual-nodes] falha na recarga do Stripe:', stripe.reason)
  if (asaas.status === 'rejected') console.error('[cron/annual-nodes] falha na recarga do Asaas:', asaas.reason)

  const ok = stripe.status === 'fulfilled' && asaas.status === 'fulfilled'
  return NextResponse.json({
    ok,
    ...(stripe.status === 'fulfilled' ? stripe.value : {}),
    asaas: asaas.status === 'fulfilled' ? asaas.value : null,
  }, { status: ok ? 200 : 500 })
}
