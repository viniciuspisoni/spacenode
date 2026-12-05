// O MENSAL pago pelo Asaas no banco (Fase 2 de docs/ASAAS-MIGRACAO.md):
// webhook, régua de cobrança, fim do período e as ações da página da
// assinatura. As regras puras ficam em ./subscriptions.ts.
//
// Princípios, os mesmos da Fase 1:
//  • só dinheiro confirmado libera produto, e a cobrança é relida na API antes
//    (quem chama já passa a cobrança relida);
//  • todo crédito é idempotente pela chave asaas:sub:<assinatura>:<ciclo>;
//  • falha de banco ou da API devolve ok: false, a rota responde 500 e o
//    Asaas reentrega. Toda etapa pode rodar de novo sem somar nada.
//
// Deps injetáveis para o teste; a rota e o cron passam as reais
// (./monthly-runtime.ts).

import type { SupabaseClient } from '@supabase/supabase-js'
import { getPlanById, type PlanId } from '@/lib/plans'
import type { AsaasPayment, AsaasSubscription } from './client'
import { isPaidStatus } from './contracts'
import { referralExpiryArgs, subscriptionEndDeadline } from './nodes-rule'
import {
  LIVE_SUBSCRIPTION_STATUSES,
  brasiliaDate,
  classifySubscriptionEvent,
  cycleDate,
  cyclePeriod,
  dunningDeadline,
  isLiveSubscriptionStatus,
  isReminderDue,
  noticeDraft,
  startOfBrasiliaDay,
  subscriptionCycleKey,
  subscriptionRevokeKey,
  type NoticeStep,
  type SubscriptionStatus,
} from './subscriptions'

export interface MonthlyStartedInfo {
  userId:         string
  planId:         string
  valueCents:     number
  subscriptionId: string
  checkoutId:     string | null
  attribution:    Record<string, string> | null
}

export interface MonthlyRenewedInfo {
  userId:         string
  planId:         string
  valueCents:     number
  subscriptionId: string
  paymentId:      string
}

export interface MonthlyEndedInfo {
  userId:         string
  planId:         string
  subscriptionId: string
  reason:         string
  nodesExpireAt:  string | null
}

export interface MonthlyDeps {
  db:                        SupabaseClient
  getSubscription:           (id: string) => Promise<AsaasSubscription>
  deleteSubscription:        (id: string) => Promise<void>
  /** Cobranças já geradas de uma assinatura (conferência do cron). */
  listSubscriptionPayments?: (id: string) => Promise<AsaasPayment[]>
  /** E-mail e nome do cliente para o rascunho da régua. Best-effort. */
  getUserContact?:           (userId: string) => Promise<{ email: string | null; name: string | null }>
  /** Funil. Best-effort: nunca devem lançar. */
  onMonthlyStarted?:         (info: MonthlyStartedInfo) => Promise<void>
  onMonthlyRenewed?:         (info: MonthlyRenewedInfo) => Promise<void>
  onMonthlyEnded?:           (info: MonthlyEndedInfo) => Promise<void>
  /** Base dos links dos rascunhos (https://spacenode.app). */
  appUrl?:                   string
  now?:                      () => Date
}

export type MonthlyResult = { ok: boolean; note: string }

const ok   = (note: string): MonthlyResult => ({ ok: true, note })
const fail = (note: string): MonthlyResult => ({ ok: false, note })

const nowOf = (deps: { now?: () => Date }) => (deps.now ?? (() => new Date()))()

export interface SubscriptionRow {
  id:                          string
  user_id:                     string
  checkout_id:                 string | null
  plan_id:                     string
  value_cents:                 number
  status:                      SubscriptionStatus
  started_at:                  string | null
  current_period_start:        string | null
  current_period_end:          string | null
  next_due_date:               string | null
  last_paid_cycle:             string | null
  last_payment_id:             string | null
  past_due_since:              string | null
  past_due_cycle:              string | null
  past_due_payment_id:         string | null
  past_due_invoice_url:        string | null
  cancel_requested_at:         string | null
  cancel_reason:               string | null
  replaces_subscription_id:    string | null
  replaced_by_subscription_id: string | null
  ended_at:                    string | null
  card_last4:                  string | null
  card_brand:                  string | null
}

export const SUBSCRIPTION_COLUMNS =
  'id, user_id, checkout_id, plan_id, value_cents, status, started_at, current_period_start, ' +
  'current_period_end, next_due_date, last_paid_cycle, last_payment_id, past_due_since, past_due_cycle, ' +
  'past_due_payment_id, past_due_invoice_url, cancel_requested_at, cancel_reason, replaces_subscription_id, ' +
  'replaced_by_subscription_id, ended_at, card_last4, card_brand'

/** Tabela ainda não criada (antes da migration 20261204120000): 42P01 no
 *  Postgres, PGRST205 no PostgREST. Sem tabela, não há assinatura. */
function isMissingTable(error: { code?: string } | null | undefined): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205'
}

async function readSubscription(db: SupabaseClient, id: string): Promise<{ row: SubscriptionRow | null; error: boolean }> {
  const { data, error } = await db.from('asaas_subscriptions').select(SUBSCRIPTION_COLUMNS).eq('id', id).maybeSingle()
  if (error) {
    if (isMissingTable(error)) return { row: null, error: false }
    console.error('[asaas mensal] leitura da assinatura falhou:', error)
    return { row: null, error: true }
  }
  return { row: (data as SubscriptionRow | null) ?? null, error: false }
}

/** A assinatura viva do usuário (no máximo uma, pelo índice único). */
export async function findLiveSubscription(db: SupabaseClient, userId: string): Promise<{ row: SubscriptionRow | null; error: boolean }> {
  const { data, error } = await db.from('asaas_subscriptions')
    .select(SUBSCRIPTION_COLUMNS)
    .eq('user_id', userId)
    .in('status', [...LIVE_SUBSCRIPTION_STATUSES])
    .limit(1)
    .maybeSingle()
  if (error) {
    if (isMissingTable(error)) return { row: null, error: false }
    console.error('[asaas mensal] leitura da assinatura viva falhou:', error)
    return { row: null, error: true }
  }
  return { row: (data as SubscriptionRow | null) ?? null, error: false }
}

/**
 * O usuário segue assinante por outro caminho? Assinatura do Stripe, anual do
 * Asaas ou outra assinatura mensal já paga. null = o banco falhou.
 * Sem a tabela do mensal (antes da migration), só olha as duas primeiras.
 *
 * O mensal que ainda espera a 1ª cobrança (pending) não conta: ele não deu
 * plano. Se contasse e a 1ª cobrança falhasse, o plano antigo ficaria sem
 * prazo. Quando ela é paga, grant_plan_nodes devolve o plano e tira o prazo.
 */
export async function hasOtherActiveBilling(
  db: SupabaseClient,
  userId: string,
  except: { checkoutId?: string; subscriptionId?: string } = {},
): Promise<boolean | null> {
  let contracts = db.from('asaas_contracts').select('id').eq('user_id', userId).eq('status', 'active')
  if (except.checkoutId) contracts = contracts.neq('checkout_id', except.checkoutId)
  let subs = db.from('asaas_subscriptions').select('id').eq('user_id', userId).in('status', ['active', 'past_due', 'canceling'])
  if (except.subscriptionId) subs = subs.neq('id', except.subscriptionId)

  const [{ data: profile, error: pErr }, { data: active, error: cErr }, { data: live, error: sErr }] = await Promise.all([
    db.from('profiles').select('stripe_subscription_id').eq('id', userId).maybeSingle(),
    contracts.limit(1),
    subs.limit(1),
  ])
  if (pErr || cErr || (sErr && !isMissingTable(sErr))) {
    console.error('[asaas] checagem de outra assinatura falhou:', pErr ?? cErr ?? sErr)
    return null
  }
  return Boolean((profile as { stripe_subscription_id?: string | null } | null)?.stripe_subscription_id) ||
    (active?.length ?? 0) > 0 ||
    (!sErr && (live?.length ?? 0) > 0)
}

// ── Nascimento da assinatura ─────────────────────────────────────────────

interface MonthlyCheckoutRow {
  id:                       string
  user_id:                  string
  plan_id:                  string | null
  billing_cycle:            string | null
  value_cents:              number
  replaces_subscription_id: string | null
  first_due_date:           string | null
  attribution:              Record<string, string> | null
}

/**
 * O que a assinatura nova herda da que ela troca (cartão ou plano novo, ou
 * reativação): o início, o período pago e, se havia, a régua aberta. Sai só
 * dos campos, para dar o mesmo resultado na primeira entrega e numa
 * reentrega (quando a antiga já está marcada como trocada).
 */
function inheritFrom(old: SubscriptionRow): Partial<SubscriptionRow> & { status: SubscriptionStatus } {
  const status: SubscriptionStatus = old.past_due_since ? 'past_due' : old.current_period_end ? 'active' : 'pending'
  return {
    status,
    started_at:           old.started_at,
    current_period_start: old.current_period_start,
    current_period_end:   old.current_period_end,
    past_due_since:       old.past_due_since,
    past_due_cycle:       old.past_due_cycle,
  }
}

/**
 * Acha a linha da assinatura ou cria a partir do checkout que a originou
 * (`subscription.checkoutSession`). Chega pelo SUBSCRIPTION_CREATED ou pela
 * 1ª cobrança, o que vier antes. Assinatura que não nasceu de um checkout do
 * mensal da SpaceNode (criada à mão no painel, por exemplo) → row null.
 *
 * Checkout de troca: a assinatura antiga é apagada no Asaas e marcada como
 * trocada ANTES de a nova entrar, porque só pode haver uma viva por conta. Se
 * algo falha no meio, a reentrega refaz o que faltou.
 */
export async function ensureSubscription(
  deps: MonthlyDeps,
  subscriptionId: string,
): Promise<{ row: SubscriptionRow | null; error: boolean }> {
  const { db } = deps
  const first = await readSubscription(db, subscriptionId)
  if (first.error || first.row) return first

  let sub: AsaasSubscription
  try {
    sub = await deps.getSubscription(subscriptionId)
  } catch (err) {
    console.error(`[asaas mensal] falha ao ler a assinatura ${subscriptionId}:`, err)
    return { row: null, error: true }
  }
  if (!sub.checkoutSession) return { row: null, error: false }

  const { data, error: cErr } = await db.from('asaas_checkouts')
    .select('id, user_id, plan_id, billing_cycle, value_cents, replaces_subscription_id, first_due_date, attribution')
    .eq('id', sub.checkoutSession)
    .maybeSingle()
  if (cErr) {
    console.error('[asaas mensal] leitura do checkout falhou:', cErr)
    return { row: null, error: true }
  }
  const checkout = data as MonthlyCheckoutRow | null
  if (!checkout) {
    console.error(`[asaas mensal] assinatura ${subscriptionId} de um checkout desconhecido ${sub.checkoutSession}`)
    return { row: null, error: false }
  }
  if (checkout.billing_cycle !== 'monthly' || !checkout.plan_id) return { row: null, error: false }

  const now = nowOf(deps)
  let inherited: ReturnType<typeof inheritFrom> = { status: 'pending' }
  if (checkout.replaces_subscription_id) {
    const old = await readSubscription(db, checkout.replaces_subscription_id)
    if (old.error) return { row: null, error: true }
    if (old.row && old.row.user_id === checkout.user_id) {
      if (isLiveSubscriptionStatus(old.row.status)) {
        try {
          await deps.deleteSubscription(old.row.id)
        } catch (err) {
          console.error(`[asaas mensal] falha ao apagar a assinatura trocada ${old.row.id}:`, err)
          return { row: null, error: true }
        }
        const { error: upErr } = await db.from('asaas_subscriptions')
          .update({
            status:                      'replaced',
            cancel_reason:               'replaced',
            replaced_by_subscription_id: subscriptionId,
            ended_at:                    now.toISOString(),
            updated_at:                  now.toISOString(),
          })
          .eq('id', old.row.id)
          .in('status', [...LIVE_SUBSCRIPTION_STATUSES])
        if (upErr) {
          console.error('[asaas mensal] marcar a assinatura trocada falhou:', upErr)
          return { row: null, error: true }
        }
        inherited = inheritFrom(old.row)
      } else if (old.row.status === 'replaced' && old.row.replaced_by_subscription_id === subscriptionId) {
        // Reentrega: a antiga já saiu por causa desta.
        inherited = inheritFrom(old.row)
      }
      // A antiga já tinha acabado por outro motivo: a nova nasce do zero.
    }
  }

  const { error: insErr } = await db.from('asaas_subscriptions').upsert({
    id:                       subscriptionId,
    user_id:                  checkout.user_id,
    checkout_id:              checkout.id,
    plan_id:                  checkout.plan_id,
    value_cents:              checkout.value_cents,
    next_due_date:            checkout.first_due_date ?? (sub.nextDueDate ? sub.nextDueDate.slice(0, 10) : null),
    replaces_subscription_id: checkout.replaces_subscription_id,
    ...inherited,
  }, { onConflict: 'id', ignoreDuplicates: true })
  if (insErr) {
    if (insErr.code === '23505') {
      // Já há outra assinatura viva nesta conta: dois checkouts pagos em
      // paralelo. Para a segunda de cobrar; a 1ª cobrança dela, se houve, é
      // estornada à mão (o log é o aviso).
      console.error(
        `[asaas mensal] ASSINATURA DUPLA: user ${checkout.user_id} já tem uma assinatura viva; ` +
        `${subscriptionId} (checkout ${checkout.id}) foi apagada no Asaas. Conferir e estornar a 1ª cobrança dela, se houve.`
      )
      try {
        await deps.deleteSubscription(subscriptionId)
      } catch (err) {
        console.error(`[asaas mensal] falha ao apagar a assinatura dupla ${subscriptionId}:`, err)
        return { row: null, error: true }
      }
      return { row: null, error: false }
    }
    console.error('[asaas mensal] criação da assinatura falhou:', insErr)
    return { row: null, error: true }
  }
  return readSubscription(db, subscriptionId)
}

// ── Cobrança paga ────────────────────────────────────────────────────────

export async function handleSubscriptionPaid(deps: MonthlyDeps, payment: AsaasPayment): Promise<MonthlyResult> {
  const { db } = deps
  if (!payment.subscription) return ok('cobrança sem assinatura')
  if (!isPaidStatus(payment.status)) return ok(`cobrança ${payment.id} está ${payment.status} — nada a creditar`)

  const ens = await ensureSubscription(deps, payment.subscription)
  if (ens.error) return fail('db')
  const row = ens.row
  if (!row) return ok(`assinatura ${payment.subscription} não é de um checkout da SpaceNode`)

  if (!isLiveSubscriptionStatus(row.status)) {
    // Não deveria acontecer: ao encerrar, a assinatura é apagada no Asaas e as
    // cobranças pendentes somem junto. Dinheiro entrou sem produto: o log é
    // o aviso para estornar ou reativar à mão.
    console.error(
      `[asaas mensal] cobrança ${payment.id} PAGA numa assinatura ${row.status} ` +
      `(${row.id}, user ${row.user_id}) — nada creditado; conferir à mão`
    )
    return ok(`assinatura ${row.status}`)
  }

  const cycle = cycleDate(payment)
  if (!cycle) {
    console.error(`[asaas mensal] cobrança ${payment.id} sem vencimento — não dá para achar o ciclo`)
    return ok('cobrança sem vencimento')
  }
  const plan = getPlanById(row.plan_id as PlanId)
  if (!plan) {
    console.error(`[asaas mensal] assinatura ${row.id} com plano inválido: ${row.plan_id}`)
    return ok('plano inválido')
  }

  const now = nowOf(deps)
  // A 1ª cobrança paga desta assinatura do Asaas ativa o plano (e, numa troca
  // de plano, é aqui que o plano novo passa a valer). As outras renovam.
  const firstOfRow = !row.last_paid_cycle
  const { data, error: grantErr } = await db.rpc('grant_plan_nodes', {
    user_id_input:   row.user_id,
    amount:          plan.nodes,
    plan_name:       plan.id,
    kind_input:      firstOfRow ? 'grant_plan' : 'grant_renewal',
    source_id_input: subscriptionCycleKey(row.id, cycle),
    source_input:    'asaas',
  })
  if (grantErr) {
    console.error('[asaas mensal] grant_plan_nodes falhou:', grantErr)
    return fail('db')
  }
  const applied = (data as { applied?: boolean } | null)?.applied !== false

  // Próximas compras abrem o checkout com o cliente (nome, CPF, endereço).
  if (payment.customer) {
    await db.from('profiles')
      .update({ asaas_customer_id: payment.customer })
      .eq('id', row.user_id)
      .is('asaas_customer_id', null)
  }

  const period = cyclePeriod(cycle)
  const knownEnd = row.current_period_end ? new Date(row.current_period_end) : null
  const advances = !knownEnd || period.end.getTime() > knownEnd.getTime()
  const clearsDunning = !row.past_due_cycle || cycle >= row.past_due_cycle
  const last4 = payment.creditCard?.creditCardNumber ?? null
  // Cancelada continua cancelada (o pagamento só estende o período). Uma
  // cobrança antiga paga com a régua aberta por uma mais nova não a fecha.
  const update: Record<string, unknown> = {
    status:          row.status === 'canceling' ? 'canceling' : clearsDunning ? 'active' : row.status,
    started_at:      row.started_at ?? period.start.toISOString(),
    last_paid_cycle: !row.last_paid_cycle || cycle > row.last_paid_cycle ? cycle : row.last_paid_cycle,
    last_payment_id: payment.id,
    updated_at:      now.toISOString(),
  }
  if (advances) {
    update.current_period_start = period.start.toISOString()
    update.current_period_end   = period.end.toISOString()
  }
  if (clearsDunning) {
    update.past_due_since       = null
    update.past_due_cycle       = null
    update.past_due_payment_id  = null
    update.past_due_invoice_url = null
  }
  if (last4 && /^\d{4}$/.test(last4)) {
    update.card_last4 = last4
    update.card_brand = payment.creditCard?.creditCardBrand ?? null
  }
  const { error: upErr } = await db.from('asaas_subscriptions').update(update).eq('id', row.id)
  if (upErr) {
    console.error('[asaas mensal] atualizar a assinatura falhou:', upErr)
    return fail('db')
  }

  if (firstOfRow && row.checkout_id) {
    await db.from('asaas_checkouts')
      .update({
        status:      'paid',
        paid_at:     now.toISOString(),
        payment_id:  payment.id,
        customer_id: payment.customer ?? null,
        updated_at:  now.toISOString(),
      })
      .eq('id', row.checkout_id)
      .in('status', ['pending', 'expired', 'canceled'])
  }

  // Prêmio do indicador, a cada cobrança paga (como no Stripe). Idempotente
  // pela chave do ciclo: roda em toda entrega.
  const { error: refErr } = await db.rpc('grant_referral_nodes', {
    referred_user_id_input: row.user_id,
    invoice_id_input:       subscriptionCycleKey(row.id, cycle),
    plan_input:             plan.id,
    ...referralExpiryArgs(now),
  })
  if (refErr) {
    console.error('[asaas mensal] grant_referral_nodes falhou:', refErr)
    return fail('db')
  }

  if (!applied) return ok(`ciclo ${cycle} da assinatura ${row.id} já creditado`)

  console.log(
    `[asaas mensal] ${firstOfRow ? 'ativação' : 'renovação'} ${plan.id} p/ user ${row.user_id} ` +
    `(+${plan.nodes} nodes, ciclo ${cycle}, assinatura ${row.id})`
  )
  if (firstOfRow && !row.replaces_subscription_id) {
    let attribution: Record<string, string> | null = null
    if (row.checkout_id) {
      const { data: chk } = await db.from('asaas_checkouts').select('attribution').eq('id', row.checkout_id).maybeSingle()
      attribution = (chk as { attribution?: Record<string, string> | null } | null)?.attribution ?? null
    }
    await deps.onMonthlyStarted?.({
      userId:         row.user_id,
      planId:         plan.id,
      valueCents:     Math.round(payment.value * 100),
      subscriptionId: row.id,
      checkoutId:     row.checkout_id,
      attribution,
    })
  } else {
    await deps.onMonthlyRenewed?.({
      userId:         row.user_id,
      planId:         plan.id,
      valueCents:     Math.round(payment.value * 100),
      subscriptionId: row.id,
      paymentId:      payment.id,
    })
  }
  return ok(firstOfRow ? 'mensal ativado' : 'mensal renovado')
}

// ── Cobrança que não passou: a régua ─────────────────────────────────────

async function createNotice(
  deps: MonthlyDeps,
  row: SubscriptionRow,
  step: NoticeStep,
  paymentKey: string,
): Promise<boolean> {
  const plan = getPlanById(row.plan_id as PlanId)
  let contact: { email: string | null; name: string | null } = { email: null, name: null }
  try {
    contact = (await deps.getUserContact?.(row.user_id)) ?? contact
  } catch (err) {
    console.warn('[asaas mensal] contato do cliente indisponível para o rascunho:', err)
  }
  const base = (deps.appUrl ?? 'https://spacenode.app').replace(/\/+$/, '')
  const since = row.past_due_since ?? nowOf(deps).toISOString()
  const draft = noticeDraft(step, {
    name:       contact.name,
    planName:   plan?.name ?? row.plan_id,
    valueCents: row.value_cents,
    dueDate:    row.past_due_cycle ?? brasiliaDate(new Date(since)),
    deadline:   dunningDeadline(since),
    invoiceUrl: row.past_due_invoice_url,
    manageUrl:  `${base}/app/billing/assinatura`,
    plansUrl:   `${base}/app/billing`,
  })
  const { error } = await deps.db.from('asaas_billing_notices').upsert({
    user_id:         row.user_id,
    subscription_id: row.id,
    payment_id:      paymentKey,
    step,
    recipient:       contact.email,
    subject:         draft.subject,
    body:            draft.body,
  }, { onConflict: 'subscription_id,payment_id,step', ignoreDuplicates: true })
  if (error) {
    console.error('[asaas mensal] gravar o rascunho da régua falhou:', error)
    return false
  }
  return true
}

/**
 * Cartão recusado, reprovado na análise de risco ou cobrança vencida.
 * Abre a régua: o plano segue até dunningDeadline, o app mostra o aviso e um
 * rascunho de e-mail vai para o dono. Quem encerra, se ninguém pagar, é o cron.
 */
export async function handleSubscriptionFailed(deps: MonthlyDeps, payment: AsaasPayment): Promise<MonthlyResult> {
  const { db } = deps
  if (!payment.subscription) return ok('cobrança sem assinatura')
  if (isPaidStatus(payment.status)) return ok(`cobrança ${payment.id} já está paga`)

  const ens = await ensureSubscription(deps, payment.subscription)
  if (ens.error) return fail('db')
  const row = ens.row
  if (!row) return ok(`assinatura ${payment.subscription} não é de um checkout da SpaceNode`)
  const now = nowOf(deps)
  if (row.status === 'past_due') {
    // Régua já aberta. Se é outra cobrança (a 1ª de uma troca de cartão feita
    // com a régua aberta, que também falhou), o prazo segue o mesmo e só o
    // link para pagar passa a ser o dela: o da assinatura antiga sumiu junto.
    if (row.past_due_payment_id !== payment.id && payment.invoiceUrl) {
      const { error } = await db.from('asaas_subscriptions')
        .update({ past_due_payment_id: payment.id, past_due_invoice_url: payment.invoiceUrl, updated_at: now.toISOString() })
        .eq('id', row.id)
        .eq('status', 'past_due')
      if (error) {
        console.error('[asaas mensal] atualizar o link da cobrança em atraso falhou:', error)
        return fail('db')
      }
    }
    return ok('régua já aberta')
  }
  if (row.status !== 'active' && row.status !== 'pending') return ok(`assinatura ${row.status}`)

  const cycle = cycleDate(payment) ?? brasiliaDate(now)
  // Um ciclo que já foi pago não reabre nada (evento atrasado).
  if (row.last_paid_cycle && cycle <= row.last_paid_cycle) return ok(`ciclo ${cycle} já pago`)

  const dueAt = startOfBrasiliaDay(cycle)
  const since = dueAt.getTime() < now.getTime() ? dueAt : now
  const opened: Partial<SubscriptionRow> = {
    status:               'past_due',
    past_due_since:       since.toISOString(),
    past_due_cycle:       cycle,
    past_due_payment_id:  payment.id,
    past_due_invoice_url: payment.invoiceUrl ?? null,
  }
  const { error } = await db.from('asaas_subscriptions')
    .update({ ...opened, updated_at: now.toISOString() })
    .eq('id', row.id)
    .in('status', ['active', 'pending'])
  if (error) {
    console.error('[asaas mensal] abrir a régua falhou:', error)
    return fail('db')
  }
  if (!(await createNotice(deps, { ...row, ...opened } as SubscriptionRow, 'payment_failed', payment.id))) return fail('db')
  console.warn(
    `[asaas mensal] cobrança ${payment.id} não passou (ciclo ${cycle}, assinatura ${row.id}, user ${row.user_id}) ` +
    `— régua aberta até ${dunningDeadline(since).toISOString()}`
  )
  return ok('régua aberta')
}

// ── Fim da assinatura ────────────────────────────────────────────────────

/**
 * Encerra a assinatura no nosso lado. O plano volta ao free e o saldo do
 * plano ganha o prazo da regra de nodes (./nodes-rule.ts), a não ser que o
 * usuário siga assinante por outro caminho. Assinatura que nunca foi paga não
 * deu plano nem nodes: só muda de status.
 *
 * Ordem da Fase 1: o prazo primeiro, o status por último. Se algo falha no
 * meio, a próxima rodada (ou a reentrega) acha a assinatura ainda viva e
 * refaz; start_nodes_grace guarda o menor prazo, então repetir não estica.
 */
export async function endSubscription(
  deps: MonthlyDeps,
  row: SubscriptionRow,
  end: { status: 'ended' | 'refunded' | 'chargeback'; reason: string; endedAt: Date },
): Promise<boolean> {
  const { db } = deps
  const now = nowOf(deps)
  const still = await hasOtherActiveBilling(db, row.user_id, { subscriptionId: row.id })
  if (still === null) return false

  let deadline: Date | null = null
  if (!still && row.started_at) {
    deadline = subscriptionEndDeadline(row.started_at, end.endedAt, now)
    const { error } = await db.rpc('start_nodes_grace', {
      user_id_input: row.user_id,
      grace_until:   deadline.toISOString(),
    })
    if (error) {
      console.error('[asaas mensal] start_nodes_grace falhou:', error)
      return false
    }
  }

  const { data: closed, error } = await db.from('asaas_subscriptions')
    .update({
      status:        end.status,
      cancel_reason: row.cancel_reason ?? end.reason,
      ended_at:      end.endedAt.toISOString(),
      updated_at:    now.toISOString(),
    })
    .eq('id', row.id)
    .in('status', [...LIVE_SUBSCRIPTION_STATUSES])
    .select('id')
  if (error) {
    console.error('[asaas mensal] encerrar a assinatura falhou:', error)
    return false
  }
  if (!closed?.length) return true

  console.log(
    `[asaas mensal] assinatura ${row.id} encerrada (${end.reason}, user ${row.user_id}) — ` +
    (still ? 'segue com outra assinatura' : deadline ? `plano no free, saldo do plano até ${deadline.toISOString()}` : 'nunca foi paga')
  )
  if (row.started_at) {
    await deps.onMonthlyEnded?.({
      userId:         row.user_id,
      planId:         row.plan_id,
      subscriptionId: row.id,
      reason:         end.reason,
      nodesExpireAt:  deadline ? deadline.toISOString() : null,
    })
  }
  return true
}

// ── Estorno e chargeback ─────────────────────────────────────────────────
//
// Sai do saldo o que a cobrança estornada creditou (a chave do ciclo), até o
// que houver de saldo. Se é a cobrança do período atual, a assinatura acaba
// na hora: apagada no Asaas e encerrada aqui. Estorno de um mês antigo só
// retira os nodes daquele mês. Estorno parcial é acordo com o cliente: só o
// log, e o ajuste é à mão.

export async function handleSubscriptionReversal(
  deps: MonthlyDeps,
  payment: AsaasPayment,
  kind: 'refund' | 'chargeback',
  partial: boolean,
): Promise<MonthlyResult> {
  const { db } = deps
  if (!payment.subscription) return ok('cobrança sem assinatura')
  const found = await readSubscription(db, payment.subscription)
  if (found.error) return fail('db')
  const row = found.row
  if (!row) return ok('assinatura desconhecida')

  if (partial) {
    console.warn(`[asaas mensal] estorno PARCIAL da cobrança ${payment.id} (assinatura ${row.id}) — ajuste à mão, se for o caso`)
    return ok('estorno parcial: só o registro')
  }
  const cycle = cycleDate(payment)
  if (!cycle) return ok('cobrança sem vencimento')

  const { error: revErr } = await db.rpc('revoke_granted_plan_nodes', {
    user_id_input:    row.user_id,
    grant_key_prefix: subscriptionCycleKey(row.id, cycle),
    revoke_key:       subscriptionRevokeKey(payment.id),
    source_input:     'asaas',
  })
  if (revErr) {
    console.error('[asaas mensal] revoke_granted_plan_nodes falhou:', revErr)
    return fail('db')
  }

  const current = row.last_paid_cycle === cycle
  if (current && isLiveSubscriptionStatus(row.status)) {
    try {
      await deps.deleteSubscription(row.id)
    } catch (err) {
      console.error(`[asaas mensal] falha ao apagar a assinatura estornada ${row.id}:`, err)
      return fail('api')
    }
    const now = nowOf(deps)
    const done = await endSubscription(deps, row, {
      status:  kind === 'refund' ? 'refunded' : 'chargeback',
      reason:  kind,
      endedAt: now,
    })
    if (!done) return fail('db')
  }
  console.warn(
    `[asaas mensal] ${kind === 'refund' ? 'ESTORNO' : 'CHARGEBACK'} da cobrança ${payment.id} ` +
    `(ciclo ${cycle}, assinatura ${row.id}, user ${row.user_id})` +
    (current ? ' — assinatura encerrada' : ' — só os nodes daquele mês')
  )
  return ok(`cobrança ${payment.id} ${kind}`)
}

// ── Eventos da assinatura (SUBSCRIPTION_*) ───────────────────────────────

export async function handleSubscriptionEvent(
  deps: MonthlyDeps,
  event: string,
  subscriptionId: string | null,
): Promise<MonthlyResult> {
  const kind = classifySubscriptionEvent(event)
  if (kind === 'ignore' || !subscriptionId) return ok(`${event} registrado`)

  if (kind === 'created') {
    const ens = await ensureSubscription(deps, subscriptionId)
    if (ens.error) return fail('db')
    return ok(ens.row ? `assinatura ${subscriptionId} registrada` : 'assinatura que não é da SpaceNode')
  }

  // Apagada ou inativada do lado do Asaas. Se fomos nós (cancelamento, troca,
  // régua, estorno), a linha já não está ativa e nada muda. Se não (o dono
  // no painel ou o próprio Asaas), vale como um cancelamento: o plano segue
  // até o fim do período pago.
  const found = await readSubscription(deps.db, subscriptionId)
  if (found.error) return fail('db')
  const row = found.row
  if (!row || (row.status !== 'active' && row.status !== 'past_due' && row.status !== 'pending')) {
    return ok(`${event} sem efeito`)
  }
  const now = nowOf(deps)
  const end = row.current_period_end ? new Date(row.current_period_end) : null
  if (row.status === 'active' && end && end.getTime() > now.getTime()) {
    const { error } = await deps.db.from('asaas_subscriptions')
      .update({ status: 'canceling', cancel_reason: 'asaas', cancel_requested_at: now.toISOString(), updated_at: now.toISOString() })
      .eq('id', row.id)
      .eq('status', 'active')
    if (error) {
      console.error('[asaas mensal] marcar cancelamento vindo do Asaas falhou:', error)
      return fail('db')
    }
    console.warn(`[asaas mensal] assinatura ${row.id} encerrada no Asaas (${event}) — plano vale até ${end.toISOString()}`)
    return ok('cancelada pelo Asaas, vale até o fim do período')
  }
  const done = await endSubscription(deps, row, { status: 'ended', reason: 'asaas', endedAt: end && end.getTime() < now.getTime() ? end : now })
  return done ? ok('encerrada pelo Asaas') : fail('db')
}

// ── Ações da página da assinatura ────────────────────────────────────────

export type CancelOutcome =
  | { ok: true; status: 'canceling' | 'ended'; endsAt: string | null }
  | { ok: false; code: 'none' | 'db' | 'api' }

/**
 * Cancelar a renovação. A assinatura é apagada no Asaas na hora: a cobrança
 * do mês seguinte, que o Asaas gera 40 dias antes, some junto e não há risco
 * de o cartão ser cobrado depois do cancelamento. O plano vale até o fim do
 * período pago; quem encerra é o cron. Assinatura que nunca foi paga acaba
 * na hora.
 *
 * A linha é marcada antes de apagar no Asaas: assim o SUBSCRIPTION_DELETED
 * que o Asaas manda de volta já a encontra cancelada. Se o Asaas falhar, a
 * marca é desfeita.
 */
export async function cancelSubscription(deps: MonthlyDeps, userId: string): Promise<CancelOutcome> {
  const { db } = deps
  const live = await findLiveSubscription(db, userId)
  if (live.error) return { ok: false, code: 'db' }
  const row = live.row
  if (!row) return { ok: false, code: 'none' }
  if (row.status === 'canceling') return { ok: true, status: 'canceling', endsAt: row.current_period_end }

  const now = nowOf(deps)
  const { error: markErr } = await db.from('asaas_subscriptions')
    .update({ status: 'canceling', cancel_reason: 'user', cancel_requested_at: now.toISOString(), updated_at: now.toISOString() })
    .eq('id', row.id)
    .eq('status', row.status)
  if (markErr) {
    console.error('[asaas mensal] marcar cancelamento falhou:', markErr)
    return { ok: false, code: 'db' }
  }
  try {
    await deps.deleteSubscription(row.id)
  } catch (err) {
    console.error(`[asaas mensal] falha ao apagar a assinatura ${row.id} no cancelamento:`, err)
    await db.from('asaas_subscriptions')
      .update({ status: row.status, cancel_reason: row.cancel_reason, cancel_requested_at: row.cancel_requested_at, updated_at: now.toISOString() })
      .eq('id', row.id)
      .eq('status', 'canceling')
    return { ok: false, code: 'api' }
  }

  if (!row.started_at) {
    const done = await endSubscription(deps, { ...row, status: 'canceling', cancel_reason: 'user' }, { status: 'ended', reason: 'user', endedAt: now })
    if (!done) return { ok: false, code: 'db' }
    return { ok: true, status: 'ended', endsAt: null }
  }
  console.log(`[asaas mensal] renovação cancelada pelo usuário ${userId} (assinatura ${row.id}) — vale até ${row.current_period_end}`)
  return { ok: true, status: 'canceling', endsAt: row.current_period_end }
}

// ── Cron: fim do período, régua e conferência ────────────────────────────

/** Uma renovação que não deu sinal em 1 dia depois do vencimento é conferida
 *  na API (o webhook pode ter se perdido). */
const RECONCILE_AFTER_MS = 24 * 60 * 60 * 1000

export interface SettleResult {
  ended:        number
  dunningEnded: number
  reminders:    number
  reconciled:   number
  failed:       number
}

async function reconcile(deps: MonthlyDeps, row: SubscriptionRow, fromCycle: string): Promise<'paid' | 'failed' | 'none'> {
  const payments = await deps.listSubscriptionPayments!(row.id)
  let outcome: 'paid' | 'failed' | 'none' = 'none'
  for (const p of payments) {
    const cycle = cycleDate(p)
    if (!cycle || cycle < fromCycle) continue
    const withSub = { ...p, subscription: p.subscription ?? row.id }
    if (isPaidStatus(p.status)) {
      const r = await handleSubscriptionPaid(deps, withSub)
      if (!r.ok) throw new Error(`conferência: ${r.note}`)
      outcome = 'paid'
    } else if (p.status === 'OVERDUE' && outcome === 'none') {
      const r = await handleSubscriptionFailed(deps, withSub)
      if (!r.ok) throw new Error(`conferência: ${r.note}`)
      outcome = 'failed'
    }
  }
  return outcome
}

/**
 * Roda de hora em hora (app/api/cron/annual-nodes):
 *  • cancelada com o período vencido → encerra;
 *  • régua no fim do prazo → confere na API se pagou; se não, apaga no Asaas,
 *    grava o rascunho de "encerrada" e encerra. Antes disso, o lembrete;
 *  • renovação sem sinal 1 dia depois do vencimento → confere na API.
 * Cada assinatura é independente: uma falha não para as outras, e a próxima
 * hora tenta de novo.
 */
export async function settleAsaasSubscriptions(deps: MonthlyDeps): Promise<SettleResult> {
  const { db } = deps
  const now = nowOf(deps)
  const out: SettleResult = { ended: 0, dunningEnded: 0, reminders: 0, reconciled: 0, failed: 0 }

  const { data, error } = await db.from('asaas_subscriptions')
    .select(SUBSCRIPTION_COLUMNS)
    .in('status', [...LIVE_SUBSCRIPTION_STATUSES])
    .order('created_at', { ascending: true })
    .limit(500)
  if (error && isMissingTable(error)) return out
  if (error) throw error

  for (const row of (data ?? []) as unknown as SubscriptionRow[]) {
    try {
      if (row.status === 'canceling') {
        const end = row.current_period_end ? new Date(row.current_period_end) : null
        if (end && end.getTime() > now.getTime()) continue
        if (await endSubscription(deps, row, { status: 'ended', reason: row.cancel_reason ?? 'user', endedAt: end ?? now })) out.ended++
        else out.failed++
        continue
      }

      if (row.status === 'past_due') {
        const since = row.past_due_since ?? now.toISOString()
        if (now.getTime() >= dunningDeadline(since).getTime()) {
          // Última conferência: pagou e o aviso se perdeu?
          if (deps.listSubscriptionPayments && row.past_due_cycle) {
            if ((await reconcile(deps, row, row.past_due_cycle)) === 'paid') { out.reconciled++; continue }
          }
          // O motivo antes de apagar: o SUBSCRIPTION_DELETED que volta do
          // Asaas pode chegar antes do fim desta rodada e encerrar por conta.
          const { error: reasonErr } = await db.from('asaas_subscriptions')
            .update({ cancel_reason: 'dunning', updated_at: now.toISOString() })
            .eq('id', row.id)
            .eq('status', 'past_due')
          if (reasonErr) throw reasonErr
          row.cancel_reason = 'dunning'
          await deps.deleteSubscription(row.id)
          if (!(await createNotice(deps, row, 'ended', row.past_due_payment_id ?? `ciclo:${row.past_due_cycle ?? 'sem'}`))) { out.failed++; continue }
          const endedAt = row.current_period_end ? new Date(row.current_period_end) : now
          if (await endSubscription(deps, row, { status: 'ended', reason: 'dunning', endedAt })) out.dunningEnded++
          else out.failed++
        } else if (isReminderDue(since, now)) {
          if (await createNotice(deps, row, 'reminder', row.past_due_payment_id ?? `ciclo:${row.past_due_cycle ?? 'sem'}`)) out.reminders++
          else out.failed++
        }
        continue
      }

      // active ou pending: a renovação (ou a 1ª cobrança) deu sinal?
      if (!deps.listSubscriptionPayments) continue
      const expected = row.status === 'active'
        ? (row.current_period_end ? new Date(row.current_period_end) : null)
        : (row.next_due_date ? startOfBrasiliaDay(row.next_due_date) : null)
      if (!expected || now.getTime() - expected.getTime() < RECONCILE_AFTER_MS) continue
      const outcome = await reconcile(deps, row, brasiliaDate(expected))
      if (outcome !== 'none') out.reconciled++
    } catch (err) {
      out.failed++
      console.error(`[asaas mensal] cron falhou na assinatura ${row.id}:`, err)
    }
  }
  return out
}
