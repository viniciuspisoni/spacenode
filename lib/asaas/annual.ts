// Recarga mensal e fim dos contratos anuais do Asaas. Roda no mesmo cron do
// anual do Stripe (app/api/cron/annual-nodes), de hora em hora.
//
//  • meses 1 a 11: grant_plan_nodes com a chave asaas:annual:<checkout>:<mês>,
//    na mesma conta de aniversários do Stripe (dueAnnualMonths). O mês 0 é do
//    webhook. Reexecutar ou recuperar uma queda do cron não duplica nada;
//  • fim do contrato: antes de encerrar, credita qualquer mês que tenha ficado
//    para trás; depois encerra e abre a janela de 90 dias do saldo, a não ser
//    que o usuário siga assinante por outro caminho.
//
// O Asaas não renova parcelamento sozinho. O aviso de renovação (30 dias
// antes, com link de um checkout novo) fica para a próxima fase.

import type { SupabaseClient } from '@supabase/supabase-js'
import { getPlanById, type PlanId } from '@/lib/plans'
import { dueAnnualMonths } from '@/lib/billing/annual'
import { graceDeadline } from '@/lib/billing/nodes'
import { annualMonthKey } from './contracts'
import { findLiveSubscription } from './monthly'

interface ActiveContract {
  id:          string
  user_id:     string
  checkout_id: string
  plan_id:     string
  starts_at:   string
  ends_at:     string
}

export async function replenishAsaasContracts(db: SupabaseClient, now: Date = new Date()) {
  let contracts = 0
  let grants = 0
  let ended = 0

  const { data, error } = await db.from('asaas_contracts')
    .select('id, user_id, checkout_id, plan_id, starts_at, ends_at')
    .eq('status', 'active')
    .order('starts_at', { ascending: true })
    .limit(1000)
  // Antes da migration 20261203120000 a tabela não existe (42P01 no Postgres,
  // PGRST205 no PostgREST): sem contrato nenhum, e o cron do Stripe segue verde.
  if (error && (error.code === '42P01' || error.code === 'PGRST205')) return { contracts, grants, ended }
  if (error) throw error

  const nowS = now.getTime() / 1000
  for (const c of (data ?? []) as ActiveContract[]) {
    const plan = getPlanById(c.plan_id as PlanId)
    if (!plan) {
      console.error(`[asaas annual] contrato ${c.id} com plano desconhecido: ${c.plan_id}`)
      continue
    }
    const start = Date.parse(c.starts_at) / 1000
    const end = Date.parse(c.ends_at) / 1000
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue

    // Um segundo antes do fim: no contrato vencido, pega os meses que o cron
    // possa ter perdido antes de encerrar.
    const due = dueAnnualMonths(start, end, Math.min(nowS, end - 1))
    if (due.length) contracts++
    for (const month of due) {
      const { data: grant, error: grantErr } = await db.rpc('grant_plan_nodes', {
        user_id_input:   c.user_id,
        amount:          plan.nodes,
        plan_name:       null,
        kind_input:      'grant_renewal',
        source_input:    'asaas',
        source_id_input: annualMonthKey(c.checkout_id, month),
      })
      if (grantErr) throw grantErr
      if ((grant as { applied?: boolean } | null)?.applied === true) grants++
    }

    if (nowS < end) continue

    const { data: closed, error: closeErr } = await db.from('asaas_contracts')
      .update({ status: 'ended', ended_at: c.ends_at })
      .eq('id', c.id)
      .eq('status', 'active')
      .select('id')
    if (closeErr) throw closeErr
    if (!closed?.length) continue
    ended++

    // Quem segue no mensal do Asaas já pago não entra na janela do saldo: o
    // plano continua pago pela assinatura. (O que espera a 1ª cobrança não
    // conta; quando ela cai, grant_plan_nodes devolve o plano.)
    const liveMonthly = await findLiveSubscription(db, c.user_id)
    if (liveMonthly.error) throw new Error('asaas_subscriptions: leitura falhou')
    if (liveMonthly.row && liveMonthly.row.status !== 'pending') continue

    const [{ data: profile, error: pErr }, { data: others, error: oErr }] = await Promise.all([
      db.from('profiles').select('stripe_subscription_id').eq('id', c.user_id).maybeSingle(),
      db.from('asaas_contracts').select('id').eq('user_id', c.user_id).eq('status', 'active').limit(1),
    ])
    if (pErr) throw pErr
    if (oErr) throw oErr
    if (profile?.stripe_subscription_id || (others?.length ?? 0) > 0) continue

    const { error: graceErr } = await db.rpc('start_nodes_grace', {
      user_id_input: c.user_id,
      grace_until:   graceDeadline(new Date(c.ends_at)).toISOString(),
    })
    if (graceErr) throw graceErr
    console.log(`[asaas annual] contrato ${c.id} encerrado (user ${c.user_id}) — saldo vale por mais 90 dias`)
  }

  return { contracts, grants, ended }
}
