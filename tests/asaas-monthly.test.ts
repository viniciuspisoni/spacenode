// Fase 2 da troca do Stripe pelo Asaas: o MENSAL no cartão, pelo checkout
// recorrente (docs/ASAAS-MIGRACAO.md). Webhook, régua de cobrança, cancelamento,
// troca de cartão ou de plano, estorno e o cron, contra um banco de mentira.
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildCheckoutBody, productMaxInstallments, productValueCents, resolveAsaasProduct } from '@/lib/asaas/checkout'
import { classifyAsaasEvent } from '@/lib/asaas/contracts'
import { parseAsaasEvent, processAsaasEvent, type ProcessDeps } from '@/lib/asaas/webhook'
import { replenishAsaasContracts } from '@/lib/asaas/annual'
import {
  cancelSubscription,
  findLiveSubscription,
  hasOtherActiveBilling,
  settleAsaasSubscriptions,
  type MonthlyDeps,
} from '@/lib/asaas/monthly'
import {
  addMonthsToDate,
  cycleDate,
  cyclePeriod,
  dunningDeadline,
  firstDueDate,
  isReminderDue,
  noticeDraft,
  subscriptionCycleKey,
} from '@/lib/asaas/subscriptions'
import { referralExpiryArgs, subscriptionEndDeadline } from '@/lib/asaas/nodes-rule'
import type { AsaasPayment, AsaasSubscription } from '@/lib/asaas/client'

// ── Banco de mentira ───────────────────────────────────────────────────────
// Só o que o mensal usa do supabase-js, mais duas regras do banco real: o
// índice único de uma assinatura viva por conta e o upsert por chave composta.

type Row = Record<string, unknown>
const LIVE = ['pending', 'active', 'past_due', 'canceling']

function fakeDb(tables: Record<string, Row[]>, opts: { missing?: string[] } = {}) {
  const ledger = new Set<string>()
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args })
    if (name === 'grant_plan_nodes') {
      const key = String(args.source_id_input)
      const applied = !ledger.has(key)
      ledger.add(key)
      if (applied) {
        const p = tables.profiles.find(r => r.id === args.user_id_input)
        if (p) Object.assign(p, { plan: args.plan_name ?? p.plan, nodes_expire_at: null })
      }
      return { data: { applied }, error: null }
    }
    if (name === 'start_nodes_grace') {
      const p = tables.profiles.find(r => r.id === args.user_id_input)
      if (p) Object.assign(p, { plan: 'free', stripe_subscription_id: null, nodes_expire_at: args.grace_until })
      return { data: null, error: null }
    }
    if (name === 'revoke_granted_plan_nodes') {
      const key = String(args.revoke_key)
      const applied = !ledger.has(key)
      ledger.add(key)
      return { data: { applied, revoked: applied ? 1800 : 0 }, error: null }
    }
    return { data: null, error: null }
  })

  function from(name: string) {
    if (opts.missing?.includes(name)) {
      const err = { data: null, error: { code: 'PGRST205', message: 'tabela não existe' } }
      const m: Record<string, unknown> = {}
      for (const k of ['select', 'update', 'upsert', 'insert', 'eq', 'neq', 'is', 'in', 'order', 'limit']) m[k] = () => m
      m.maybeSingle = async () => err
      m.single = async () => err
      m.then = (res: (v: unknown) => unknown) => Promise.resolve(err).then(res)
      return m
    }
    const t = (tables[name] ??= [])
    let op: 'select' | 'update' | 'upsert' | 'insert' = 'select'
    let payload: Row = {}
    let upsertOpts: { onConflict?: string; ignoreDuplicates?: boolean } = {}
    let returning = false
    let limitN = Infinity
    const filters: ((r: Row) => boolean)[] = []

    const exec = async () => {
      const hits = () => t.filter(r => filters.every(f => f(r)))
      // Cópias, como o PostgREST: quem lê não enxerga um update feito depois.
      if (op === 'select') return { data: hits().slice(0, limitN).map(r => ({ ...r })), error: null }
      if (op === 'update') {
        const hit = hits()
        hit.forEach(r => Object.assign(r, payload))
        return { data: returning ? hit : null, error: null }
      }
      if (op === 'upsert') {
        const keys = (upsertOpts.onConflict ?? 'id').split(',').map(s => s.trim())
        const existing = t.find(r => keys.every(k => r[k] === payload[k]))
        if (existing) {
          if (!upsertOpts.ignoreDuplicates) Object.assign(existing, payload)
          return { data: null, error: null }
        }
        const row: Row = { status: name === 'asaas_billing_notices' ? 'draft' : 'pending', ...payload }
        if (name === 'asaas_billing_notices') row.id ??= `notice_${t.length + 1}`
        if (name === 'asaas_subscriptions' && LIVE.includes(String(row.status)) &&
          t.some(r => r.user_id === row.user_id && LIVE.includes(String(r.status)))) {
          return { data: null, error: { code: '23505', message: 'uq_asaas_subscriptions_one_live' } }
        }
        t.push(row)
        return { data: null, error: null }
      }
      t.push({ ...payload })
      return { data: null, error: null }
    }
    const one = () => exec().then(({ data, error }) => ({ data: Array.isArray(data) ? (data[0] ?? null) : data, error }))

    const b = {
      select: () => { if (op !== 'select') returning = true; return b },
      update: (p: Row) => { op = 'update'; payload = p; return b },
      upsert: (p: Row, o?: typeof upsertOpts) => { op = 'upsert'; payload = p; upsertOpts = o ?? {}; return b },
      insert: (p: Row) => { op = 'insert'; payload = p; return b },
      eq: (c: string, v: unknown) => { filters.push(r => r[c] === v); return b },
      neq: (c: string, v: unknown) => { filters.push(r => r[c] !== v); return b },
      is: (c: string, v: unknown) => { filters.push(r => (r[c] ?? null) === v); return b },
      in: (c: string, vs: unknown[]) => { filters.push(r => vs.includes(r[c])); return b },
      order: () => b,
      limit: (n: number) => { limitN = n; return b },
      maybeSingle: one,
      single: one,
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => exec().then(res, rej),
    }
    return b
  }

  return { db: { from, rpc } as unknown as SupabaseClient, calls, rpc }
}

// ── Cenário ────────────────────────────────────────────────────────────────

const USER = '22222222-2222-2222-2222-222222222222'
const NOW = new Date('2026-12-08T15:00:00Z')

function tables(): Record<string, Row[]> {
  return {
    profiles: [{ id: USER, plan: 'free', stripe_subscription_id: null, asaas_customer_id: null, nodes_expire_at: null }],
    asaas_checkouts: [
      { id: 'chk_m', user_id: USER, product_type: 'plan', plan_id: 'pro', billing_cycle: 'monthly', value_cents: 29900, status: 'pending', attribution: { sn_aid: 'a1' }, replaces_subscription_id: null, first_due_date: '2026-12-08' },
    ],
    asaas_contracts: [],
    asaas_subscriptions: [],
    asaas_billing_notices: [],
  }
}

const sub = (over: Partial<AsaasSubscription> = {}): AsaasSubscription => ({
  id: 'sub_1', customer: 'cus_1', status: 'ACTIVE', billingType: 'CREDIT_CARD', cycle: 'MONTHLY',
  value: 299, nextDueDate: '2026-12-08', checkoutSession: 'chk_m', ...over,
} as AsaasSubscription)

const pay = (over: Partial<AsaasPayment> = {}): AsaasPayment => ({
  id: 'pay_1', customer: 'cus_1', status: 'CONFIRMED', billingType: 'CREDIT_CARD', value: 299,
  subscription: 'sub_1', checkoutSession: 'chk_m', dueDate: '2026-12-08', originalDueDate: '2026-12-08',
  invoiceUrl: 'https://sandbox.asaas.com/i/pay_1', creditCard: { creditCardNumber: '4242', creditCardBrand: 'VISA' },
  ...over,
})

interface World {
  db:        SupabaseClient
  t:         Record<string, Row[]>
  calls:     { name: string; args: Record<string, unknown> }[]
  monthly:   Omit<MonthlyDeps, 'db' | 'now'> & {
    deleteSubscription: ReturnType<typeof vi.fn>
    onMonthlyStarted:   ReturnType<typeof vi.fn>
    onMonthlyRenewed:   ReturnType<typeof vi.fn>
    onMonthlyEnded:     ReturnType<typeof vi.fn>
  }
  payments:  Record<string, AsaasPayment>
  subs:      Record<string, AsaasSubscription>
  deliver:   (event: string, ref: { payment?: string; subscription?: string }, now?: Date) => Promise<{ ok: boolean; note: string }>
  full:      (now: Date) => MonthlyDeps
}

function world(seed: Record<string, Row[]> = tables(), dbOpts: { missing?: string[] } = {}): World {
  const { db, calls } = fakeDb(seed, dbOpts)
  const payments: Record<string, AsaasPayment> = {}
  const subs: Record<string, AsaasSubscription> = { sub_1: sub() }
  const monthly = {
    getSubscription:          vi.fn(async (id: string) => { const s = subs[id]; if (!s) throw new Error('404'); return s }),
    deleteSubscription:       vi.fn(async () => {}),
    listSubscriptionPayments: vi.fn(async (id: string) => Object.values(payments).filter(p => p.subscription === id)),
    getUserContact:           vi.fn(async () => ({ email: 'cliente@example.com', name: 'Ana Souza' })),
    onMonthlyStarted:         vi.fn(async () => {}),
    onMonthlyRenewed:         vi.fn(async () => {}),
    onMonthlyEnded:           vi.fn(async () => {}),
    appUrl:                   'https://spacenode.app',
  }
  let n = 0
  const deliver: World['deliver'] = (event, ref, now = NOW) => {
    const deps: ProcessDeps = {
      db,
      getPayment:     vi.fn(async (id: string) => { const p = payments[id]; if (!p) throw new Error('404'); return p }),
      getInstallment: vi.fn(async () => ({ id: 'ins', installmentCount: 1, value: 0 })),
      now:            () => now,
      monthly,
    }
    const body = { id: `evt_${++n}`, event, ...(ref.payment ? { payment: { id: ref.payment } } : {}), ...(ref.subscription ? { subscription: { id: ref.subscription } } : {}) }
    return processAsaasEvent(deps, parseAsaasEvent(body)!)
  }
  return { db, t: seed, calls, monthly, payments, subs, deliver, full: (now) => ({ db, ...monthly, now: () => now }) }
}

const subRow = (w: World, id = 'sub_1') => w.t.asaas_subscriptions.find(r => r.id === id)!
const grants = (w: World) => w.calls.filter(c => c.name === 'grant_plan_nodes')
const graces = (w: World) => w.calls.filter(c => c.name === 'start_nodes_grace')

/** Assinatura paga no 1º ciclo (08/12/2026), pronta para os outros cenários. */
async function paidWorld(): Promise<World> {
  const w = world()
  w.payments.pay_1 = pay()
  await w.deliver('SUBSCRIPTION_CREATED', { subscription: 'sub_1' })
  await w.deliver('PAYMENT_CONFIRMED', { payment: 'pay_1' })
  return w
}

// ── Regras puras ───────────────────────────────────────────────────────────

describe('mensal: regras puras', () => {
  it('1ª cobrança: hoje, ou o fim do período já pago', () => {
    expect(firstDueDate(NOW)).toBe('2026-12-08')
    expect(firstDueDate(NOW, '2026-12-20T14:00:00Z')).toBe('2026-12-20')
    expect(firstDueDate(NOW, '2026-11-20T14:00:00Z')).toBe('2026-12-08')
    // 01h UTC do dia 09 ainda é dia 08 em Brasília
    expect(firstDueDate(new Date('2026-12-09T01:00:00Z'))).toBe('2026-12-08')
  })

  it('ciclo e período: 31/01 + 1 mês = 28/02, em Brasília', () => {
    expect(addMonthsToDate('2027-01-31', 1)).toBe('2027-02-28')
    expect(addMonthsToDate('2027-12-15', 1)).toBe('2028-01-15')
    expect(cycleDate({ dueDate: '2027-01-10', originalDueDate: '2027-01-08' })).toBe('2027-01-08')
    expect(cycleDate({ dueDate: null, originalDueDate: null })).toBeNull()
    const p = cyclePeriod('2026-12-08')
    expect(p.start.toISOString()).toBe('2026-12-08T03:00:00.000Z')
    expect(p.end.toISOString()).toBe('2027-01-08T03:00:00.000Z')
  })

  it('régua: 7 dias de prazo, lembrete nos 2 últimos', () => {
    const since = '2027-01-08T03:00:00.000Z'
    expect(dunningDeadline(since).toISOString()).toBe('2027-01-15T03:00:00.000Z')
    expect(isReminderDue(since, new Date('2027-01-12T12:00:00Z'))).toBe(false)
    expect(isReminderDue(since, new Date('2027-01-13T04:00:00Z'))).toBe(true)
    expect(isReminderDue(since, new Date('2027-01-15T04:00:00Z'))).toBe(false)
  })

  it('chave por assinatura e ciclo, longe das do anual e do Stripe', () => {
    expect(subscriptionCycleKey('sub_1', '2026-12-08')).toBe('asaas:sub:sub_1:2026-12-08')
  })

  it('eventos novos: cobrança que falhou e a assinatura', () => {
    expect(classifyAsaasEvent('PAYMENT_OVERDUE')).toBe('failed')
    expect(classifyAsaasEvent('PAYMENT_CREDIT_CARD_CAPTURE_REFUSED')).toBe('failed')
    expect(classifyAsaasEvent('PAYMENT_REPROVED_BY_RISK_ANALYSIS')).toBe('failed')
    expect(classifyAsaasEvent('SUBSCRIPTION_CREATED')).toBe('subscription')
    expect(classifyAsaasEvent('SUBSCRIPTION_DELETED')).toBe('subscription')
    expect(classifyAsaasEvent('SUBSCRIPTION_UPDATED')).toBe('ignore')
    expect(classifyAsaasEvent('PAYMENT_CREATED')).toBe('ignore')
    expect(parseAsaasEvent({ id: 'e', event: 'SUBSCRIPTION_CREATED', subscription: { id: 'sub_9' } }))
      .toEqual({ id: 'e', event: 'SUBSCRIPTION_CREATED', paymentId: null, checkoutId: null, subscriptionId: 'sub_9' })
  })

  it('rascunho da régua: valor, prazo, link da fatura e da página', () => {
    const d = noticeDraft('payment_failed', {
      name: 'Ana Souza', planName: 'Pro', valueCents: 29900, dueDate: '2027-01-08',
      deadline: new Date('2027-01-15T03:00:00Z'), invoiceUrl: 'https://asaas/i/1',
      manageUrl: 'https://spacenode.app/app/billing/assinatura', plansUrl: 'https://spacenode.app/app/billing',
    })
    expect(d.subject).toContain('renovar')
    expect(d.body).toContain('Oi, Ana!')
    expect(d.body).toContain('R$ 299,00')
    expect(d.body).toContain('08/01/2027')
    expect(d.body).toContain('15/01/2027')
    expect(d.body).toContain('https://asaas/i/1')
    expect(d.body).toContain('https://spacenode.app/app/billing/assinatura')
    expect(d.body).toContain('Equipe SpaceNode')
  })
})

// ── Checkout ───────────────────────────────────────────────────────────────

describe('mensal: checkout recorrente', () => {
  it('sem a flag, o mensal segue recusado pelo Asaas', () => {
    expect(resolveAsaasProduct({ type: 'plan', id: 'pro', billing: 'monthly' })).toEqual({ error: 'cycle' })
    expect(resolveAsaasProduct({ type: 'plan', id: 'pro', billing: 'monthly' }, { monthly: false })).toEqual({ error: 'cycle' })
  })

  it('com a flag: só cartão, RECURRENT, valor de um mês, sem parcelas', () => {
    const r = resolveAsaasProduct({ type: 'plan', id: 'pro', billing: 'monthly' }, { monthly: true })
    if (!('product' in r)) throw new Error('produto')
    expect(productValueCents(r.product)).toBe(29900)
    expect(productMaxInstallments(r.product)).not.toBe(12)
    const body = buildCheckoutBody(r.product, { userId: USER, appUrl: 'https://spacenode.app', imageBase64: 'img', nextDueDate: '2026-12-20' })
    expect(body.billingTypes).toEqual(['CREDIT_CARD'])
    expect(body.chargeTypes).toEqual(['RECURRENT'])
    expect(body.subscription).toEqual({ cycle: 'MONTHLY', nextDueDate: '2026-12-20' })
    expect(body).not.toHaveProperty('installment')
    expect(body.items[0]).toMatchObject({ name: 'SpaceNode Pro mensal', value: 299 })
    expect(body.callback.successUrl).toBe('https://spacenode.app/app/billing?asaas=ok')
  })

  it('troca pela página da assinatura volta para ela', () => {
    const r = resolveAsaasProduct({ type: 'plan', id: 'studio', billing: 'monthly' }, { monthly: true })
    if (!('product' in r)) throw new Error('produto')
    const body = buildCheckoutBody(r.product, { userId: USER, appUrl: 'https://spacenode.app', imageBase64: 'img', nextDueDate: '2027-01-08', returnPath: '/app/billing/assinatura' })
    expect(body.callback.successUrl).toBe('https://spacenode.app/app/billing/assinatura?asaas=ok')
  })

  it('mensal sem vencimento da 1ª cobrança não monta', () => {
    const r = resolveAsaasProduct({ type: 'plan', id: 'pro', billing: 'monthly' }, { monthly: true })
    if (!('product' in r)) throw new Error('produto')
    expect(() => buildCheckoutBody(r.product, { userId: USER, appUrl: null as unknown as string, imageBase64: 'img' })).toThrow()
    expect(() => buildCheckoutBody(r.product, { userId: USER, appUrl: 'x', imageBase64: 'img', nextDueDate: '08/12/2026' })).toThrow()
  })
})

// ── Webhook ────────────────────────────────────────────────────────────────

describe('mensal: cobrança paga', () => {
  it('SUBSCRIPTION_CREATED registra a assinatura do checkout, sem crédito', async () => {
    const w = world()
    const r = await w.deliver('SUBSCRIPTION_CREATED', { subscription: 'sub_1' })
    expect(r.ok).toBe(true)
    expect(subRow(w)).toMatchObject({ user_id: USER, checkout_id: 'chk_m', plan_id: 'pro', value_cents: 29900, status: 'pending', next_due_date: '2026-12-08' })
    expect(grants(w)).toHaveLength(0)
  })

  it('1ª cobrança: plano e nodes do mês, uma vez só, e o funil', async () => {
    const w = await paidWorld()
    expect(grants(w)).toHaveLength(1)
    expect(grants(w)[0].args).toMatchObject({
      user_id_input: USER, amount: 1800, plan_name: 'pro', kind_input: 'grant_plan',
      source_id_input: 'asaas:sub:sub_1:2026-12-08', source_input: 'asaas',
    })
    expect(subRow(w)).toMatchObject({
      status: 'active', last_paid_cycle: '2026-12-08', card_last4: '4242', card_brand: 'VISA',
      current_period_end: '2027-01-08T03:00:00.000Z', started_at: '2026-12-08T03:00:00.000Z',
    })
    expect(w.t.profiles[0]).toMatchObject({ plan: 'pro', asaas_customer_id: 'cus_1' })
    expect(w.t.asaas_checkouts[0]).toMatchObject({ status: 'paid', payment_id: 'pay_1' })
    expect(w.monthly.onMonthlyStarted).toHaveBeenCalledTimes(1)
    expect(w.monthly.onMonthlyStarted.mock.calls[0][0]).toMatchObject({ planId: 'pro', valueCents: 29900, subscriptionId: 'sub_1', attribution: { sn_aid: 'a1' } })
    expect(w.calls.find(c => c.name === 'grant_referral_nodes')?.args).toMatchObject({ invoice_id_input: 'asaas:sub:sub_1:2026-12-08', plan_input: 'pro' })

    // Reentrega e o RECEIVED de 32 dias depois: mesma chave, nada a mais.
    w.payments.pay_1 = pay({ status: 'RECEIVED' })
    await w.deliver('PAYMENT_CONFIRMED', { payment: 'pay_1' })
    await w.deliver('PAYMENT_RECEIVED', { payment: 'pay_1' })
    expect(grants(w).filter(g => (g.args as Row).source_id_input === 'asaas:sub:sub_1:2026-12-08')).toHaveLength(3)
    expect(w.monthly.onMonthlyStarted).toHaveBeenCalledTimes(1)
    expect(w.monthly.onMonthlyRenewed).not.toHaveBeenCalled()
  })

  it('a cobrança pode chegar antes do SUBSCRIPTION_CREATED', async () => {
    const w = world()
    w.payments.pay_1 = pay()
    const r = await w.deliver('PAYMENT_CONFIRMED', { payment: 'pay_1' })
    expect(r.ok).toBe(true)
    expect(subRow(w).status).toBe('active')
    await w.deliver('SUBSCRIPTION_CREATED', { subscription: 'sub_1' })
    expect(w.t.asaas_subscriptions).toHaveLength(1)
  })

  it('renovação: grant_renewal com a chave do ciclo novo e o período avança', async () => {
    const w = await paidWorld()
    w.payments.pay_2 = pay({ id: 'pay_2', dueDate: '2027-01-08', originalDueDate: '2027-01-08' })
    await w.deliver('PAYMENT_CONFIRMED', { payment: 'pay_2' }, new Date('2027-01-08T12:00:00Z'))
    expect(grants(w).at(-1)!.args).toMatchObject({ kind_input: 'grant_renewal', source_id_input: 'asaas:sub:sub_1:2027-01-08' })
    expect(subRow(w)).toMatchObject({ last_paid_cycle: '2027-01-08', current_period_end: '2027-02-08T03:00:00.000Z' })
    expect(w.monthly.onMonthlyRenewed).toHaveBeenCalledTimes(1)
  })

  it('assinatura que não nasceu de um checkout da SpaceNode: nada', async () => {
    const w = world()
    w.subs.sub_x = sub({ id: 'sub_x', checkoutSession: null })
    w.payments.pay_x = pay({ id: 'pay_x', subscription: 'sub_x', checkoutSession: null })
    const r = await w.deliver('PAYMENT_CONFIRMED', { payment: 'pay_x' })
    expect(r.ok).toBe(true)
    expect(grants(w)).toHaveLength(0)
    expect(w.t.asaas_subscriptions).toHaveLength(0)
  })

  it('sem o mensal ligado no webhook, cobrança de assinatura não vira anual', async () => {
    const { db, calls } = fakeDb(tables())
    const deps: ProcessDeps = {
      db,
      getPayment: vi.fn(async () => pay()),
      getInstallment: vi.fn(async () => ({ id: 'ins', installmentCount: 1, value: 0 })),
      now: () => NOW,
    }
    const r = await processAsaasEvent(deps, { id: 'e1', event: 'PAYMENT_CONFIRMED', paymentId: 'pay_1', checkoutId: null })
    expect(r.ok).toBe(true)
    expect(calls).toHaveLength(0)
  })

  it('segunda assinatura viva na mesma conta: apagada no Asaas, sem crédito', async () => {
    const w = await paidWorld()
    w.t.asaas_checkouts.push({ id: 'chk_dup', user_id: USER, product_type: 'plan', plan_id: 'studio', billing_cycle: 'monthly', value_cents: 49900, status: 'pending', attribution: {}, replaces_subscription_id: null, first_due_date: '2026-12-08' })
    w.subs.sub_dup = sub({ id: 'sub_dup', checkoutSession: 'chk_dup' })
    w.payments.pay_dup = pay({ id: 'pay_dup', subscription: 'sub_dup', checkoutSession: 'chk_dup' })
    const r = await w.deliver('PAYMENT_CONFIRMED', { payment: 'pay_dup' })
    expect(r.ok).toBe(true)
    expect(w.monthly.deleteSubscription).toHaveBeenCalledWith('sub_dup')
    expect(grants(w)).toHaveLength(1)
    expect(w.t.asaas_subscriptions).toHaveLength(1)
  })
})

describe('mensal: régua de cobrança', () => {
  async function failedWorld() {
    const w = await paidWorld()
    w.payments.pay_2 = pay({ id: 'pay_2', status: 'PENDING', dueDate: '2027-01-08', originalDueDate: '2027-01-08', invoiceUrl: 'https://sandbox.asaas.com/i/pay_2' })
    const r = await w.deliver('PAYMENT_CREDIT_CARD_CAPTURE_REFUSED', { payment: 'pay_2' }, new Date('2027-01-08T13:00:00Z'))
    expect(r.ok).toBe(true)
    return w
  }

  it('cartão recusado: plano segue, régua aberta e um rascunho para o dono', async () => {
    const w = await failedWorld()
    expect(subRow(w)).toMatchObject({
      status: 'past_due', past_due_cycle: '2027-01-08', past_due_since: '2027-01-08T03:00:00.000Z',
      past_due_payment_id: 'pay_2', past_due_invoice_url: 'https://sandbox.asaas.com/i/pay_2',
    })
    expect(w.t.profiles[0].plan).toBe('pro')
    expect(w.t.asaas_billing_notices).toHaveLength(1)
    expect(w.t.asaas_billing_notices[0]).toMatchObject({ step: 'payment_failed', status: 'draft', recipient: 'cliente@example.com', payment_id: 'pay_2' })
    expect(String(w.t.asaas_billing_notices[0].body)).toContain('15/01/2027')

    // O PAYMENT_OVERDUE da mesma cobrança não abre outra régua nem outro rascunho.
    w.payments.pay_2 = { ...w.payments.pay_2, status: 'OVERDUE' }
    await w.deliver('PAYMENT_OVERDUE', { payment: 'pay_2' }, new Date('2027-01-10T13:00:00Z'))
    expect(w.t.asaas_billing_notices).toHaveLength(1)
    expect(subRow(w).past_due_since).toBe('2027-01-08T03:00:00.000Z')
  })

  it('pagou a fatura com outro cartão: régua fechada', async () => {
    const w = await failedWorld()
    w.payments.pay_2 = { ...w.payments.pay_2, status: 'CONFIRMED' }
    await w.deliver('PAYMENT_CONFIRMED', { payment: 'pay_2' }, new Date('2027-01-09T13:00:00Z'))
    expect(subRow(w)).toMatchObject({ status: 'active', past_due_since: null, past_due_cycle: null, current_period_end: '2027-02-08T03:00:00.000Z' })
  })

  it('cron: lembrete 2 dias antes; no prazo, confere, apaga no Asaas e encerra', async () => {
    const w = await failedWorld()
    w.payments.pay_2 = { ...w.payments.pay_2, status: 'OVERDUE' }

    let out = await settleAsaasSubscriptions(w.full(new Date('2027-01-11T12:00:00Z')))
    expect(out).toMatchObject({ reminders: 0, dunningEnded: 0 })
    out = await settleAsaasSubscriptions(w.full(new Date('2027-01-13T12:00:00Z')))
    expect(out.reminders).toBe(1)
    await settleAsaasSubscriptions(w.full(new Date('2027-01-13T13:00:00Z')))
    expect(w.t.asaas_billing_notices.filter(n => n.step === 'reminder')).toHaveLength(1)

    out = await settleAsaasSubscriptions(w.full(new Date('2027-01-15T04:00:00Z')))
    expect(out.dunningEnded).toBe(1)
    expect(w.monthly.deleteSubscription).toHaveBeenCalledWith('sub_1')
    expect(subRow(w)).toMatchObject({ status: 'ended', cancel_reason: 'dunning' })
    expect(w.t.asaas_billing_notices.filter(n => n.step === 'ended')).toHaveLength(1)
    // O saldo do plano ganha o prazo da regra de nodes a partir do fim do
    // período pago (08/01), não do fim da régua.
    expect(graces(w)).toHaveLength(1)
    expect(graces(w)[0].args.grace_until).toBe(subscriptionEndDeadline('2026-12-08T03:00:00.000Z', '2027-01-08T03:00:00.000Z', new Date('2027-01-15T04:00:00Z')).toISOString())
    expect(w.t.profiles[0].plan).toBe('free')
    expect(w.monthly.onMonthlyEnded).toHaveBeenCalledWith(expect.objectContaining({ reason: 'dunning' }))

    // Mais uma rodada: nada de novo.
    out = await settleAsaasSubscriptions(w.full(new Date('2027-01-15T05:00:00Z')))
    expect(out).toEqual({ ended: 0, dunningEnded: 0, reminders: 0, reconciled: 0, failed: 0 })
    expect(graces(w)).toHaveLength(1)
  })

  it('cron no prazo: o pagamento estava lá e o aviso se perdeu', async () => {
    const w = await failedWorld()
    w.payments.pay_2 = { ...w.payments.pay_2, status: 'CONFIRMED' }
    const out = await settleAsaasSubscriptions(w.full(new Date('2027-01-15T04:00:00Z')))
    expect(out.reconciled).toBe(1)
    expect(w.monthly.deleteSubscription).not.toHaveBeenCalled()
    expect(subRow(w).status).toBe('active')
  })

  it('troca de cartão com a régua aberta que também falha: o link de pagar passa a ser o da nova', async () => {
    const w = await failedWorld()
    w.t.asaas_checkouts.push({ id: 'chk_r', user_id: USER, product_type: 'plan', plan_id: 'pro', billing_cycle: 'monthly', value_cents: 29900, status: 'pending', attribution: {}, replaces_subscription_id: 'sub_1', first_due_date: '2027-01-10' })
    w.subs.sub_2 = sub({ id: 'sub_2', checkoutSession: 'chk_r', nextDueDate: '2027-01-10' })
    await w.deliver('SUBSCRIPTION_CREATED', { subscription: 'sub_2' }, new Date('2027-01-10T12:00:00Z'))
    expect(subRow(w, 'sub_2')).toMatchObject({ status: 'past_due', past_due_since: '2027-01-08T03:00:00.000Z' })
    // O link da antiga sumiu com ela: a nova não herda.
    expect(subRow(w, 'sub_2').past_due_invoice_url ?? null).toBeNull()
    w.payments.pay_3 = pay({ id: 'pay_3', subscription: 'sub_2', status: 'PENDING', dueDate: '2027-01-10', originalDueDate: '2027-01-10', invoiceUrl: 'https://sandbox.asaas.com/i/pay_3' })
    await w.deliver('PAYMENT_CREDIT_CARD_CAPTURE_REFUSED', { payment: 'pay_3' }, new Date('2027-01-10T12:05:00Z'))
    expect(subRow(w, 'sub_2')).toMatchObject({ status: 'past_due', past_due_since: '2027-01-08T03:00:00.000Z', past_due_invoice_url: 'https://sandbox.asaas.com/i/pay_3' })
  })
})

describe('mensal: cancelamento', () => {
  it('cancela a renovação: apaga no Asaas na hora, plano até o fim do período', async () => {
    const w = await paidWorld()
    const out = await cancelSubscription(w.full(new Date('2026-12-20T12:00:00Z')), USER)
    expect(out).toEqual({ ok: true, status: 'canceling', endsAt: '2027-01-08T03:00:00.000Z' })
    expect(w.monthly.deleteSubscription).toHaveBeenCalledWith('sub_1')
    expect(subRow(w)).toMatchObject({ status: 'canceling', cancel_reason: 'user' })

    // O SUBSCRIPTION_DELETED que volta do Asaas não muda nada.
    await w.deliver('SUBSCRIPTION_DELETED', { subscription: 'sub_1' }, new Date('2026-12-20T12:01:00Z'))
    expect(subRow(w).status).toBe('canceling')

    // Antes do fim do período, o cron não encerra; depois, encerra.
    expect((await settleAsaasSubscriptions(w.full(new Date('2027-01-07T12:00:00Z')))).ended).toBe(0)
    expect(w.t.profiles[0].plan).toBe('pro')
    expect((await settleAsaasSubscriptions(w.full(new Date('2027-01-08T04:00:00Z')))).ended).toBe(1)
    expect(subRow(w)).toMatchObject({ status: 'ended', cancel_reason: 'user', ended_at: '2027-01-08T03:00:00.000Z' })
    expect(graces(w)).toHaveLength(1)
    expect(w.t.profiles[0].plan).toBe('free')
  })

  it('o Asaas fora do ar: nada muda e a tela mostra o erro', async () => {
    const w = await paidWorld()
    w.monthly.deleteSubscription.mockRejectedValueOnce(new Error('503'))
    const out = await cancelSubscription(w.full(NOW), USER)
    expect(out).toEqual({ ok: false, code: 'api' })
    expect(subRow(w).status).toBe('active')
    expect(subRow(w).cancel_reason ?? null).toBeNull()
  })

  it('assinatura que nunca foi cobrada acaba na hora, sem mexer no saldo', async () => {
    const w = world()
    await w.deliver('SUBSCRIPTION_CREATED', { subscription: 'sub_1' })
    const out = await cancelSubscription(w.full(NOW), USER)
    expect(out).toEqual({ ok: true, status: 'ended', endsAt: null })
    expect(subRow(w).status).toBe('ended')
    expect(graces(w)).toHaveLength(0)
  })

  it('sem assinatura viva', async () => {
    const w = world()
    expect(await cancelSubscription(w.full(NOW), USER)).toEqual({ ok: false, code: 'none' })
  })

  it('apagada no painel do Asaas: vale como cancelamento até o fim do período', async () => {
    const w = await paidWorld()
    await w.deliver('SUBSCRIPTION_DELETED', { subscription: 'sub_1' }, new Date('2026-12-20T12:00:00Z'))
    expect(subRow(w)).toMatchObject({ status: 'canceling', cancel_reason: 'asaas' })
  })
})

describe('mensal: troca de cartão ou de plano', () => {
  async function replacedWorld(planId = 'studio') {
    const w = await paidWorld()
    w.t.asaas_checkouts.push({ id: 'chk_r', user_id: USER, product_type: 'plan', plan_id: planId, billing_cycle: 'monthly', value_cents: planId === 'studio' ? 49900 : 29900, status: 'pending', attribution: {}, replaces_subscription_id: 'sub_1', first_due_date: '2027-01-08' })
    w.subs.sub_2 = sub({ id: 'sub_2', checkoutSession: 'chk_r', nextDueDate: '2027-01-08', value: planId === 'studio' ? 499 : 299 })
    await w.deliver('SUBSCRIPTION_CREATED', { subscription: 'sub_2' }, new Date('2026-12-20T12:00:00Z'))
    return w
  }

  it('a nova herda o período pago; a antiga é apagada no Asaas e marcada como trocada', async () => {
    const w = await replacedWorld()
    expect(w.monthly.deleteSubscription).toHaveBeenCalledWith('sub_1')
    expect(subRow(w, 'sub_1')).toMatchObject({ status: 'replaced', cancel_reason: 'replaced', replaced_by_subscription_id: 'sub_2' })
    expect(subRow(w, 'sub_2')).toMatchObject({
      status: 'active', plan_id: 'studio', replaces_subscription_id: 'sub_1',
      started_at: '2026-12-08T03:00:00.000Z', current_period_end: '2027-01-08T03:00:00.000Z',
    })
    // Até a próxima cobrança, segue o plano antigo.
    expect(w.t.profiles[0].plan).toBe('pro')
    expect(graces(w)).toHaveLength(0)
  })

  it('reentrega do SUBSCRIPTION_CREATED não apaga de novo', async () => {
    const w = await replacedWorld()
    await w.deliver('SUBSCRIPTION_CREATED', { subscription: 'sub_2' }, new Date('2026-12-20T12:05:00Z'))
    expect(w.monthly.deleteSubscription).toHaveBeenCalledTimes(1)
  })

  it('o plano novo vale na 1ª cobrança da nova, que é renovação no funil', async () => {
    const w = await replacedWorld()
    w.payments.pay_s = pay({ id: 'pay_s', subscription: 'sub_2', checkoutSession: 'chk_r', value: 499, dueDate: '2027-01-08', originalDueDate: '2027-01-08' })
    await w.deliver('PAYMENT_CONFIRMED', { payment: 'pay_s' }, new Date('2027-01-08T12:00:00Z'))
    expect(grants(w).at(-1)!.args).toMatchObject({ plan_name: 'studio', amount: 4000, source_id_input: 'asaas:sub:sub_2:2027-01-08' })
    expect(w.t.profiles[0].plan).toBe('studio')
    expect(w.monthly.onMonthlyStarted).toHaveBeenCalledTimes(1)
    expect(w.monthly.onMonthlyRenewed).toHaveBeenCalledTimes(1)
    expect(subRow(w, 'sub_2')).toMatchObject({ status: 'active', current_period_end: '2027-02-08T03:00:00.000Z' })
  })

  it('reativar uma cancelada: volta a ativa com o mesmo período', async () => {
    const w = await paidWorld()
    await cancelSubscription(w.full(new Date('2026-12-15T12:00:00Z')), USER)
    w.t.asaas_checkouts.push({ id: 'chk_back', user_id: USER, product_type: 'plan', plan_id: 'pro', billing_cycle: 'monthly', value_cents: 29900, status: 'pending', attribution: {}, replaces_subscription_id: 'sub_1', first_due_date: '2027-01-08' })
    w.subs.sub_3 = sub({ id: 'sub_3', checkoutSession: 'chk_back', nextDueDate: '2027-01-08' })
    await w.deliver('SUBSCRIPTION_CREATED', { subscription: 'sub_3' }, new Date('2026-12-16T12:00:00Z'))
    expect(subRow(w, 'sub_1').status).toBe('replaced')
    expect(subRow(w, 'sub_3')).toMatchObject({ status: 'active', current_period_end: '2027-01-08T03:00:00.000Z' })
    // E o cron não encerra nada no fim do período: a nova assumiu.
    await settleAsaasSubscriptions(w.full(new Date('2027-01-08T04:00:00Z')))
    expect(graces(w)).toHaveLength(0)
  })
})

describe('mensal: estorno e chargeback', () => {
  it('estorno do mês atual: retira os nodes do ciclo e encerra na hora', async () => {
    const w = await paidWorld()
    w.payments.pay_1 = pay({ status: 'REFUNDED' })
    const r = await w.deliver('PAYMENT_REFUNDED', { payment: 'pay_1' }, new Date('2026-12-10T12:00:00Z'))
    expect(r.ok).toBe(true)
    expect(w.calls.find(c => c.name === 'revoke_granted_plan_nodes')!.args).toMatchObject({
      grant_key_prefix: 'asaas:sub:sub_1:2026-12-08', revoke_key: 'asaas:sub-revoke:pay_1', source_input: 'asaas',
    })
    expect(w.monthly.deleteSubscription).toHaveBeenCalledWith('sub_1')
    expect(subRow(w)).toMatchObject({ status: 'refunded', cancel_reason: 'refund' })
    expect(graces(w)).toHaveLength(1)
  })

  it('estorno parcial: só o registro', async () => {
    const w = await paidWorld()
    w.payments.pay_1 = pay({ status: 'CONFIRMED' })
    await w.deliver('PAYMENT_PARTIALLY_REFUNDED', { payment: 'pay_1' })
    expect(w.calls.find(c => c.name === 'revoke_granted_plan_nodes')).toBeUndefined()
    expect(subRow(w).status).toBe('active')
  })

  it('chargeback de um mês antigo: só os nodes daquele mês', async () => {
    const w = await paidWorld()
    w.payments.pay_2 = pay({ id: 'pay_2', dueDate: '2027-01-08', originalDueDate: '2027-01-08' })
    await w.deliver('PAYMENT_CONFIRMED', { payment: 'pay_2' }, new Date('2027-01-08T12:00:00Z'))
    w.payments.pay_1 = pay({ status: 'CHARGEBACK_REQUESTED' })
    await w.deliver('PAYMENT_CHARGEBACK_REQUESTED', { payment: 'pay_1' }, new Date('2027-01-20T12:00:00Z'))
    expect(w.calls.find(c => c.name === 'revoke_granted_plan_nodes')!.args).toMatchObject({ grant_key_prefix: 'asaas:sub:sub_1:2026-12-08' })
    expect(subRow(w).status).toBe('active')
  })
})

describe('mensal: cron de conferência', () => {
  it('renovação sem aviso 1 dia depois do vencimento: confere na API e credita', async () => {
    const w = await paidWorld()
    w.payments.pay_2 = pay({ id: 'pay_2', dueDate: '2027-01-08', originalDueDate: '2027-01-08' })
    const early = await settleAsaasSubscriptions(w.full(new Date('2027-01-08T12:00:00Z')))
    expect(early.reconciled).toBe(0)
    const late = await settleAsaasSubscriptions(w.full(new Date('2027-01-09T04:00:00Z')))
    expect(late.reconciled).toBe(1)
    expect(grants(w).at(-1)!.args).toMatchObject({ source_id_input: 'asaas:sub:sub_1:2027-01-08', kind_input: 'grant_renewal' })
  })

  it('sem a tabela (antes da migration): nada quebra', async () => {
    const w = world(tables(), { missing: ['asaas_subscriptions'] })
    expect(await settleAsaasSubscriptions(w.full(NOW))).toEqual({ ended: 0, dunningEnded: 0, reminders: 0, reconciled: 0, failed: 0 })
    expect(await findLiveSubscription(w.db, USER)).toEqual({ row: null, error: false })
    expect(await hasOtherActiveBilling(w.db, USER)).toBe(false)
  })
})

describe('mensal: outra assinatura segura o plano', () => {
  it('pendente não conta; paga conta', async () => {
    const w = world()
    await w.deliver('SUBSCRIPTION_CREATED', { subscription: 'sub_1' })
    expect(await hasOtherActiveBilling(w.db, USER)).toBe(false)
    w.payments.pay_1 = pay()
    await w.deliver('PAYMENT_CONFIRMED', { payment: 'pay_1' })
    expect(await hasOtherActiveBilling(w.db, USER)).toBe(true)
    expect(await hasOtherActiveBilling(w.db, USER, { subscriptionId: 'sub_1' })).toBe(false)
  })

  it('fim do anual do Asaas com o mensal já pago: sem janela do saldo', async () => {
    const w = await paidWorld()
    w.t.asaas_contracts.push({ id: 'ctr_1', user_id: USER, checkout_id: 'chk_a', plan_id: 'pro', status: 'active', starts_at: '2025-12-01T12:00:00Z', ends_at: '2026-12-01T12:00:00Z' })
    const out = await replenishAsaasContracts(w.db, new Date('2026-12-08T16:00:00Z'))
    expect(out.ended).toBe(1)
    expect(graces(w)).toHaveLength(0)
  })

  it('fim do anual com o mensal ainda esperando a 1ª cobrança: janela normal', async () => {
    const w = world()
    await w.deliver('SUBSCRIPTION_CREATED', { subscription: 'sub_1' })
    w.t.asaas_contracts.push({ id: 'ctr_1', user_id: USER, checkout_id: 'chk_a', plan_id: 'pro', status: 'active', starts_at: '2025-12-01T12:00:00Z', ends_at: '2026-12-01T12:00:00Z' })
    await replenishAsaasContracts(w.db, new Date('2026-12-08T16:00:00Z'))
    expect(graces(w)).toHaveLength(1)
  })
})

// ── A ponte com a regra de nodes (lib/asaas/nodes-rule.ts) ─────────────────
// Hoje: a regra de setembro (90 dias depois do fim) e o prêmio sem validade.
// Depois da PR #386, ao rebasear, estes dois testes mudam: toda assinatura
// mensal do Asaas começa depois da vigência (07/12/2026), então o saldo do
// plano expira no próprio fim da assinatura, e o prêmio ganha validade.

describe('regra de saldo no fim', () => {
  it('hoje: 90 dias depois do fim da assinatura', () => {
    const end = '2027-01-08T03:00:00.000Z'
    expect(subscriptionEndDeadline('2026-12-08T03:00:00.000Z', end, new Date('2027-01-15T04:00:00Z')).toISOString())
      .toBe('2027-04-08T03:00:00.000Z')
  })

  it('hoje: prêmio do indicador sem validade', () => {
    expect(referralExpiryArgs(NOW)).toEqual({})
  })
})
