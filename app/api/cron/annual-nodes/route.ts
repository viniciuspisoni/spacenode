import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createAdminClient } from '@/lib/supabase/admin'
import { isAuthorizedCron } from '@/lib/cron-auth'
import { replenishAnnualNodes } from '@/lib/billing/annual'
import { replenishAsaasContracts } from '@/lib/asaas/annual'
import { settleAsaasSubscriptions } from '@/lib/asaas/monthly'
import { monthlyDeps } from '@/lib/asaas/monthly-runtime'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Recarga mensal do anual (Stripe e Asaas) e, na Fase 2, o mensal do Asaas:
// fim do período das canceladas, régua de cobrança e conferência das
// renovações sem aviso. Os três são independentes: a falha de um não impede
// os outros; o 500 sai se qualquer um falhou, e a próxima hora recupera
// (tudo aqui é idempotente).
export async function GET(req: NextRequest) {
  if (!isAuthorizedCron(req)) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  const db = createAdminClient()

  const [stripe, asaas, monthly] = await Promise.allSettled([
    replenishAnnualNodes(new Stripe(process.env.STRIPE_SECRET_KEY!), db),
    replenishAsaasContracts(db),
    settleAsaasSubscriptions(monthlyDeps(db)),
  ])
  if (stripe.status === 'rejected') console.error('[cron/annual-nodes] falha na recarga do Stripe:', stripe.reason)
  if (asaas.status === 'rejected') console.error('[cron/annual-nodes] falha na recarga do Asaas:', asaas.reason)
  if (monthly.status === 'rejected') console.error('[cron/annual-nodes] falha no mensal do Asaas:', monthly.reason)

  const ok = stripe.status === 'fulfilled' && asaas.status === 'fulfilled' && monthly.status === 'fulfilled'
  return NextResponse.json({
    ok,
    ...(stripe.status === 'fulfilled' ? stripe.value : {}),
    asaas: asaas.status === 'fulfilled' ? asaas.value : null,
    asaasMonthly: monthly.status === 'fulfilled' ? monthly.value : null,
  }, { status: ok ? 200 : 500 })
}
