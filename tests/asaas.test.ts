import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  buildCheckoutBody,
  callbackBaseUrl,
  productValueCents,
  resolveAsaasProduct,
} from '@/lib/asaas/checkout'
import { annualMonthKey, annualRevokeKey, classifyAsaasEvent, contractPeriod, packKey } from '@/lib/asaas/contracts'
import { isValidWebhookToken, parseAsaasEvent, processAsaasEvent, reversalNodesDeadline, type ProcessDeps } from '@/lib/asaas/webhook'
import { replenishAsaasContracts } from '@/lib/asaas/annual'
import type { AsaasPayment } from '@/lib/asaas/client'

// ── Banco de mentira: só o que o webhook e o cron usam do supabase-js ─────

type Row = Record<string, unknown>

function fakeDb(
  tables: Record<string, Row[]>,
  defaults: Record<string, Row> = {},
  failOnce: string[] = [],
) {
  const ledger = new Set<string>()
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args })
    const f = failOnce.indexOf(name)
    if (f >= 0) {
      failOnce.splice(f, 1)
      return { data: null, error: { message: `${name} caiu` } }
    }
    if (name === 'revoke_granted_plan_nodes') {
      const key = String(args.revoke_key)
      const applied = !ledger.has(key)
      ledger.add(key)
      return { data: { applied, revoked: applied ? 1800 : 0 }, error: null }
    }
    if (name === 'grant_plan_nodes') {
      const key = String(args.source_id_input)
      const applied = !ledger.has(key)
      ledger.add(key)
      return { data: { applied }, error: null }
    }
    if (name === 'add_lumen_pack') {
      const key = String(args.stripe_session_id_input)
      if (!ledger.has(key)) {
        ledger.add(key)
        tables.lumen_packs.push({ user_id: args.user_id_input, stripe_session_id: key, nodes_remaining: args.pack_size_input, status: 'active' })
      }
      return { data: null, error: null }
    }
    return { data: { applied: false }, error: null }
  })

  function from(name: string) {
    const t = (tables[name] ??= [])
    let op: 'select' | 'update' | 'upsert' | 'insert' = 'select'
    let payload: Row = {}
    let opts: { onConflict?: string; ignoreDuplicates?: boolean } = {}
    let returning = false
    let limitN = Infinity
    const filters: ((r: Row) => boolean)[] = []

    const exec = async () => {
      const hits = () => t.filter(r => filters.every(f => f(r)))
      if (op === 'select') return { data: hits().slice(0, limitN), error: null }
      if (op === 'update') {
        const hit = hits()
        hit.forEach(r => Object.assign(r, payload))
        return { data: returning ? hit : null, error: null }
      }
      if (op === 'upsert') {
        const key = opts.onConflict ?? 'id'
        const existing = t.find(r => r[key] === payload[key])
        if (existing) { if (!opts.ignoreDuplicates) Object.assign(existing, payload) }
        else t.push({ id: `${name}_${t.length + 1}`, ...defaults[name], ...payload })
        return { data: null, error: null }
      }
      t.push({ ...defaults[name], ...payload })
      return { data: null, error: null }
    }
    const one = () => exec().then(({ data, error }) => ({ data: Array.isArray(data) ? (data[0] ?? null) : data, error }))

    const b = {
      select: () => { if (op !== 'select') returning = true; return b },
      update: (p: Row) => { op = 'update'; payload = p; return b },
      upsert: (p: Row, o?: typeof opts) => { op = 'upsert'; payload = p; opts = o ?? {}; return b },
      insert: (p: Row) => { op = 'insert'; payload = p; return b },
      eq: (c: string, v: unknown) => { filters.push(r => r[c] === v); return b },
      neq: (c: string, v: unknown) => { filters.push(r => r[c] !== v); return b },
      is: (c: string, v: unknown) => { filters.push(r => (r[c] ?? null) === v); return b },
      in: (c: string, vs: unknown[]) => { filters.push(r => vs.includes(r[c])); return b },
      gte: (c: string, v: string) => { filters.push(r => String(r[c]) >= v); return b },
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

const USER = '11111111-1111-1111-1111-111111111111'

function baseTables(): Record<string, Row[]> {
  return {
    profiles: [{ id: USER, plan: 'free', stripe_subscription_id: null, asaas_customer_id: null }],
    asaas_checkouts: [
      { id: 'chk_annual', user_id: USER, product_type: 'plan', plan_id: 'pro', pack_size: null, value_cents: 269100, status: 'pending', attribution: { sn_aid: 'x' }, payment_id: null, installment_id: null, customer_id: null, paid_at: null },
      { id: 'chk_pack', user_id: USER, product_type: 'extra', plan_id: null, pack_size: 500, value_cents: 8900, status: 'pending', attribution: {}, payment_id: null, installment_id: null, customer_id: null, paid_at: null },
    ],
    asaas_contracts: [],
    lumen_packs: [],
  }
}

const payment = (over: Partial<AsaasPayment>): AsaasPayment => ({
  id: 'pay_1', customer: 'cus_1', status: 'CONFIRMED', billingType: 'CREDIT_CARD', value: 224.25,
  checkoutSession: 'chk_annual', installment: 'ins_1', installmentNumber: 1, ...over,
})

const NOW = new Date('2026-12-03T15:00:00Z')
/** Depois da vigência da regra de nodes de dezembro/2026 (08/12). */
const DEZ = new Date('2026-12-10T15:00:00Z')

function deps(db: SupabaseClient, payments: Record<string, AsaasPayment>, extra: Partial<ProcessDeps> = {}): ProcessDeps {
  return {
    db,
    getPayment: vi.fn(async (id: string) => {
      const p = payments[id]
      if (!p) throw new Error('404')
      return p
    }),
    getInstallment: vi.fn(async () => ({ id: 'ins_1', installmentCount: 12, value: 2691 })),
    onSubscriptionStarted: vi.fn(async () => {}),
    now: () => NOW,
    ...extra,
  }
}

const evt = (id: string, event: string, paymentId: string | null, checkoutId: string | null = null) =>
  ({ id, event, paymentId, checkoutId })

// ── Checkout ─────────────────────────────────────────────────────────────

describe('produto vendido pelo Asaas', () => {
  it('só o anual dos planos da vitrine e os três packs', () => {
    expect(resolveAsaasProduct({ type: 'plan', id: 'pro', billing: 'annual' })).toMatchObject({ product: { type: 'plan', billing: 'annual' } })
    expect(resolveAsaasProduct({ type: 'plan', id: 'pro', billing: 'monthly' })).toEqual({ error: 'cycle' })
    expect(resolveAsaasProduct({ type: 'plan', id: 'starter', billing: 'annual' })).toEqual({ error: 'plan' })
    expect(resolveAsaasProduct({ type: 'plan', id: 'office', billing: 'annual' })).toEqual({ error: 'plan' })
    expect(resolveAsaasProduct({ type: 'extra', id: 1500 })).toMatchObject({ product: { type: 'extra' } })
    expect(resolveAsaasProduct({ type: 'extra', id: 1000 })).toEqual({ error: 'pack' })
    expect(resolveAsaasProduct({ type: 'lumen', id: 500 })).toEqual({ error: 'type' })
    expect(resolveAsaasProduct(null)).toEqual({ error: 'type' })
  })

  it('anual: Pix à vista ou cartão em até 12x, pelo total do ano', () => {
    const r = resolveAsaasProduct({ type: 'plan', id: 'studio', billing: 'annual' })
    if (!('product' in r)) throw new Error('produto')
    expect(productValueCents(r.product)).toBe(449100)
    const body = buildCheckoutBody(r.product, { userId: USER, appUrl: 'https://spacenode.app/', imageBase64: 'img' })
    expect(body.billingTypes).toEqual(['PIX', 'CREDIT_CARD'])
    expect(body.chargeTypes).toEqual(['DETACHED', 'INSTALLMENT'])
    expect(body.installment).toEqual({ maxInstallmentCount: 12 })
    expect(body.items[0]).toMatchObject({ name: 'SpaceNode Studio anual', value: 4491, quantity: 1, imageBase64: 'img' })
    expect(body.callback.successUrl).toBe('https://spacenode.app/app/billing?asaas=ok')
    expect(body.externalReference).toBe(`user:${USER}`)
    expect(body).not.toHaveProperty('customer')
  })

  it('pack: só à vista; reaproveita o cliente do Asaas quando há', () => {
    const r = resolveAsaasProduct({ type: 'extra', id: 4000 })
    if (!('product' in r)) throw new Error('produto')
    const body = buildCheckoutBody(r.product, { userId: USER, appUrl: 'https://spacenode.app', imageBase64: 'img', customerId: 'cus_9' })
    expect(body.chargeTypes).toEqual(['DETACHED'])
    expect(body).not.toHaveProperty('installment')
    expect(body.items[0]).toMatchObject({ name: '4.000 nodes extras', value: 499 })
    expect(body.customer).toBe('cus_9')
  })

  it('callback sempre em URL pública (o Asaas recusa localhost)', () => {
    expect(callbackBaseUrl('http://localhost:3000')).toBe('https://spacenode.app')
    expect(callbackBaseUrl(undefined)).toBe('https://spacenode.app')
    expect(callbackBaseUrl('https://preview-x.vercel.app/')).toBe('https://preview-x.vercel.app')
  })
})

// ── Regras puras ─────────────────────────────────────────────────────────

describe('contrato e eventos', () => {
  it('contrato de 12 meses, 29/02 vira 28/02', () => {
    expect(contractPeriod(new Date('2026-12-03T15:00:00Z')).endsAt.toISOString()).toBe('2027-12-03T15:00:00.000Z')
    expect(contractPeriod(new Date('2028-02-29T10:00:00Z')).endsAt.toISOString()).toBe('2029-02-28T10:00:00.000Z')
  })

  it('classifica os eventos', () => {
    expect(classifyAsaasEvent('PAYMENT_CONFIRMED')).toBe('paid')
    expect(classifyAsaasEvent('PAYMENT_RECEIVED')).toBe('paid')
    expect(classifyAsaasEvent('PAYMENT_REFUNDED')).toBe('refund')
    expect(classifyAsaasEvent('PAYMENT_CHARGEBACK_REQUESTED')).toBe('chargeback')
    expect(classifyAsaasEvent('CHECKOUT_EXPIRED')).toBe('checkout')
    expect(classifyAsaasEvent('PAYMENT_CREATED')).toBe('ignore')
  })

  it('token do webhook: igual, sem vazar por tamanho', () => {
    expect(isValidWebhookToken('abc', 'abc')).toBe(true)
    expect(isValidWebhookToken('abd', 'abc')).toBe(false)
    expect(isValidWebhookToken('ab', 'abc')).toBe(false)
    expect(isValidWebhookToken(null, 'abc')).toBe(false)
    expect(isValidWebhookToken('abc', undefined)).toBe(false)
  })

  it('lê o evento do corpo', () => {
    expect(parseAsaasEvent({ id: 'evt_1', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1' } }))
      .toEqual({ id: 'evt_1', event: 'PAYMENT_RECEIVED', paymentId: 'pay_1', checkoutId: null })
    expect(parseAsaasEvent({ id: 'evt_2', event: 'CHECKOUT_PAID', checkout: { id: 'chk' } }))
      .toEqual({ id: 'evt_2', event: 'CHECKOUT_PAID', paymentId: null, checkoutId: 'chk' })
    expect(parseAsaasEvent({ event: 'PAYMENT_RECEIVED' })).toBeNull()
    expect(parseAsaasEvent('x')).toBeNull()
  })
})

// ── Webhook ──────────────────────────────────────────────────────────────

describe('webhook do Asaas', () => {
  it('12x: as 12 confirmações ativam o anual uma vez só', async () => {
    const tables = baseTables()
    const { db, calls } = fakeDb(tables, { asaas_contracts: { status: 'active' } })
    const payments: Record<string, AsaasPayment> = {}
    for (let n = 1; n <= 12; n++) payments[`pay_${n}`] = payment({ id: `pay_${n}`, installmentNumber: n })
    const d = deps(db, payments)

    for (let n = 12; n >= 1; n--) {
      const r = await processAsaasEvent(d, evt(`evt_${n}`, 'PAYMENT_CONFIRMED', `pay_${n}`))
      expect(r.ok).toBe(true)
    }

    const grants = calls.filter(c => c.name === 'grant_plan_nodes')
    expect(grants).toHaveLength(12)
    expect(new Set(grants.map(g => g.args.source_id_input))).toEqual(new Set([annualMonthKey('chk_annual', 0)]))
    expect(grants[0].args).toMatchObject({ user_id_input: USER, amount: 1800, plan_name: 'pro', kind_input: 'grant_plan', source_input: 'asaas' })
    expect(d.onSubscriptionStarted).toHaveBeenCalledTimes(1)
    expect(d.onSubscriptionStarted).toHaveBeenCalledWith(expect.objectContaining({ planId: 'pro', valueCents: 269100, installments: 12 }))

    expect(tables.asaas_contracts).toHaveLength(1)
    expect(tables.asaas_contracts[0]).toMatchObject({
      checkout_id: 'chk_annual', plan_id: 'pro', installment_count: 12, status: 'active',
      starts_at: '2026-12-03T15:00:00.000Z', ends_at: '2027-12-03T15:00:00.000Z',
    })
    expect(tables.asaas_checkouts[0]).toMatchObject({ status: 'paid', payment_id: 'pay_12', installment_id: 'ins_1', customer_id: 'cus_1' })
    expect(tables.profiles[0].asaas_customer_id).toBe('cus_1')
  })

  it('Pix ainda pendente ou cobrança fora de checkout não creditam', async () => {
    const tables = baseTables()
    const { db, calls } = fakeDb(tables)
    const d = deps(db, {
      pay_p: payment({ id: 'pay_p', status: 'PENDING', billingType: 'PIX', installment: null, installmentNumber: null }),
      pay_x: payment({ id: 'pay_x', checkoutSession: null }),
      pay_u: payment({ id: 'pay_u', checkoutSession: 'chk_desconhecido' }),
    })
    expect((await processAsaasEvent(d, evt('e1', 'PAYMENT_RECEIVED', 'pay_p'))).ok).toBe(true)
    expect((await processAsaasEvent(d, evt('e2', 'PAYMENT_CONFIRMED', 'pay_x'))).ok).toBe(true)
    expect((await processAsaasEvent(d, evt('e3', 'PAYMENT_CONFIRMED', 'pay_u'))).ok).toBe(true)
    expect(calls).toHaveLength(0)
  })

  it('API fora do ar devolve falha (o Asaas reentrega)', async () => {
    const { db } = fakeDb(baseTables())
    const r = await processAsaasEvent(deps(db, {}), evt('e1', 'PAYMENT_CONFIRMED', 'pay_sumiu'))
    expect(r.ok).toBe(false)
  })

  it('estorno do anual tira só os nodes do contrato e dá 90 dias ao resto, uma vez só', async () => {
    const tables = baseTables()
    const { db, calls } = fakeDb(tables, { asaas_contracts: { status: 'active' } })
    const paid = payment({ id: 'pay_1' })
    const d = deps(db, { pay_1: paid, pay_2: payment({ id: 'pay_2', installmentNumber: 2, status: 'REFUNDED' }) })
    await processAsaasEvent(d, evt('e1', 'PAYMENT_CONFIRMED', 'pay_1'))

    paid.status = 'REFUNDED'
    expect((await processAsaasEvent(d, evt('e2', 'PAYMENT_REFUNDED', 'pay_1'))).ok).toBe(true)
    expect((await processAsaasEvent(d, evt('e3', 'PAYMENT_REFUNDED', 'pay_2'))).ok).toBe(true)

    const revoke = calls.filter(c => c.name === 'revoke_granted_plan_nodes')
    expect(revoke).toHaveLength(1)
    expect(revoke[0].args).toEqual({
      user_id_input: USER, grant_key_prefix: 'asaas:annual:chk_annual:', revoke_key: annualRevokeKey('chk_annual'), source_input: 'asaas',
    })
    // O prefixo casa com as chaves de todos os meses do contrato, e só com elas.
    expect(annualMonthKey('chk_annual', 11).startsWith(String(revoke[0].args.grant_key_prefix))).toBe(true)
    expect(annualMonthKey('chk_annual_2', 0).startsWith(String(revoke[0].args.grant_key_prefix))).toBe(false)

    const grace = calls.filter(c => c.name === 'start_nodes_grace')
    expect(grace).toHaveLength(1)
    expect(grace[0].args).toEqual({ user_id_input: USER, grace_until: '2027-03-03T15:00:00.000Z' })
    // Retirada antes do prazo: o prazo vale para o saldo que sobrou.
    expect(calls.indexOf(revoke[0])).toBeLessThan(calls.indexOf(grace[0]))
    expect(tables.asaas_contracts[0]).toMatchObject({ status: 'refunded', ended_at: NOW.toISOString() })
    expect(tables.asaas_checkouts[0]).toMatchObject({ status: 'refunded' })

    // Confirmação atrasada de outra parcela não reativa nada.
    paid.status = 'CONFIRMED'
    await processAsaasEvent(d, evt('e4', 'PAYMENT_CONFIRMED', 'pay_1'))
    expect(calls.filter(c => c.name === 'grant_plan_nodes')).toHaveLength(1)
  })

  it('chargeback com outra assinatura ativa não derruba o plano', async () => {
    const tables = baseTables()
    tables.profiles[0].stripe_subscription_id = 'sub_stripe'
    const { db, calls } = fakeDb(tables, { asaas_contracts: { status: 'active' } })
    const p = payment({ id: 'pay_1' })
    const d = deps(db, { pay_1: p })
    await processAsaasEvent(d, evt('e1', 'PAYMENT_CONFIRMED', 'pay_1'))
    p.status = 'CHARGEBACK_REQUESTED'
    await processAsaasEvent(d, evt('e2', 'PAYMENT_CHARGEBACK_REQUESTED', 'pay_1'))
    expect(tables.asaas_contracts[0]).toMatchObject({ status: 'chargeback' })
    expect(calls.filter(c => c.name === 'revoke_granted_plan_nodes')).toHaveLength(1)
    expect(calls.filter(c => c.name === 'start_nodes_grace')).toHaveLength(0)
  })

  it('estorno que cai no meio: o contrato segue ativo e a reentrega refaz tudo', async () => {
    const tables = baseTables()
    const { db, calls } = fakeDb(tables, { asaas_contracts: { status: 'active' } }, ['start_nodes_grace'])
    const paid = payment({ id: 'pay_1' })
    const d = deps(db, { pay_1: paid })
    await processAsaasEvent(d, evt('e1', 'PAYMENT_CONFIRMED', 'pay_1'))
    paid.status = 'REFUNDED'

    expect((await processAsaasEvent(d, evt('e2', 'PAYMENT_REFUNDED', 'pay_1'))).ok).toBe(false)
    expect(tables.asaas_contracts[0]).toMatchObject({ status: 'active' })

    expect((await processAsaasEvent(d, evt('e2', 'PAYMENT_REFUNDED', 'pay_1'))).ok).toBe(true)
    expect(tables.asaas_contracts[0]).toMatchObject({ status: 'refunded' })
    const revoke = calls.filter(c => c.name === 'revoke_granted_plan_nodes')
    expect(revoke).toHaveLength(2)
    expect(new Set(revoke.map(r => r.args.revoke_key)).size).toBe(1)
    expect(calls.filter(c => c.name === 'start_nodes_grace')).toHaveLength(2)
  })

  it('pack no Pix credita uma vez; estorno zera o que sobrou do pack', async () => {
    const tables = baseTables()
    const { db, calls } = fakeDb(tables)
    const pix = payment({ id: 'pay_pix', billingType: 'PIX', status: 'RECEIVED', checkoutSession: 'chk_pack', installment: null, installmentNumber: null })
    const d = deps(db, { pay_pix: pix })
    await processAsaasEvent(d, evt('e1', 'PAYMENT_RECEIVED', 'pay_pix'))
    await processAsaasEvent(d, evt('e2', 'PAYMENT_RECEIVED', 'pay_pix'))
    expect(calls.filter(c => c.name === 'add_lumen_pack').map(c => c.args.stripe_session_id_input))
      .toEqual([packKey('chk_pack'), packKey('chk_pack')])
    expect(tables.lumen_packs).toHaveLength(1)
    expect(tables.asaas_checkouts[1]).toMatchObject({ status: 'paid', payment_id: 'pay_pix' })
    expect(calls.filter(c => c.name === 'grant_plan_nodes')).toHaveLength(0)

    pix.status = 'REFUNDED'
    await processAsaasEvent(d, evt('e3', 'PAYMENT_REFUNDED', 'pay_pix'))
    expect(tables.lumen_packs[0]).toMatchObject({ nodes_remaining: 0, status: 'expired' })
    expect(tables.asaas_checkouts[1]).toMatchObject({ status: 'refunded' })
  })

  it('checkout expirado só muda o que ainda estava pendente', async () => {
    const tables = baseTables()
    tables.asaas_checkouts[1].status = 'paid'
    const { db } = fakeDb(tables)
    const d = deps(db, {})
    await processAsaasEvent(d, evt('e1', 'CHECKOUT_EXPIRED', null, 'chk_annual'))
    await processAsaasEvent(d, evt('e2', 'CHECKOUT_EXPIRED', null, 'chk_pack'))
    expect(tables.asaas_checkouts[0].status).toBe('expired')
    expect(tables.asaas_checkouts[1].status).toBe('paid')
  })
})

// ── Regra de nodes de dezembro/2026 ──────────────────────────────────────
// NOW (03/12) é antes da vigência (08/12): os testes acima seguem a regra de
// setembro. DEZ é depois dela.

describe('regra de nodes de dezembro/2026 no Asaas', () => {
  const pixPack = () => payment({
    id: 'pay_pix', billingType: 'PIX', status: 'RECEIVED', checkoutSession: 'chk_pack',
    installment: null, installmentNumber: null,
  })

  it('pack comprado antes da vigência: sem validade (a RPC não recebe o 4º parâmetro)', async () => {
    const { db, calls } = fakeDb(baseTables())
    await processAsaasEvent(deps(db, { pay_pix: pixPack() }), evt('e1', 'PAYMENT_RECEIVED', 'pay_pix'))
    expect(calls.find(c => c.name === 'add_lumen_pack')!.args).not.toHaveProperty('expires_at_input')
  })

  it('pack comprado depois da vigência: vence 12 meses depois da compra', async () => {
    const { db, calls } = fakeDb(baseTables())
    await processAsaasEvent(deps(db, { pay_pix: pixPack() }, { now: () => DEZ }), evt('e1', 'PAYMENT_RECEIVED', 'pay_pix'))
    expect(calls.find(c => c.name === 'add_lumen_pack')!.args)
      .toMatchObject({ expires_at_input: '2027-12-10T15:00:00.000Z' })
  })

  it('prêmio de indicação do anual: sem validade antes, 12 meses depois da vigência', async () => {
    for (const [now, want] of [[NOW, undefined], [DEZ, '2027-12-10T15:00:00.000Z']] as const) {
      const { db, calls } = fakeDb(baseTables(), { asaas_contracts: { status: 'active' } })
      await processAsaasEvent(deps(db, { pay_1: payment({ id: 'pay_1' }) }, { now: () => now }), evt('e1', 'PAYMENT_CONFIRMED', 'pay_1'))
      const ref = calls.find(c => c.name === 'grant_referral_nodes')!
      expect(ref.args).toMatchObject({ referred_user_id_input: USER, plan_input: 'pro' })
      expect(ref.args.expires_at_input).toBe(want)
    }
  })

  it('estorno de anual novo, de quem não tinha prazo correndo: o saldo que sobra expira na hora', async () => {
    const tables = baseTables()
    const { db, calls } = fakeDb(tables, { asaas_contracts: { status: 'active' } })
    const paid = payment({ id: 'pay_1' })
    const d = deps(db, { pay_1: paid }, { now: () => DEZ })
    await processAsaasEvent(d, evt('e1', 'PAYMENT_CONFIRMED', 'pay_1'))
    expect(tables.asaas_contracts[0]).not.toHaveProperty('reversal_nodes_expire_at')

    paid.status = 'REFUNDED'
    expect((await processAsaasEvent(d, evt('e2', 'PAYMENT_REFUNDED', 'pay_1'))).ok).toBe(true)
    const grace = calls.filter(c => c.name === 'start_nodes_grace')
    expect(grace).toHaveLength(1)
    expect(grace[0].args).toEqual({ user_id_input: USER, grace_until: DEZ.toISOString() })
  })

  it('estorno devolve o prazo que o saldo tinha antes da compra (os 90 dias de um mensal antigo)', async () => {
    // Ex-assinante do mensal de antes da vigência, ainda nos 90 dias, compra o
    // anual e se arrepende: volta ao prazo que tinha.
    const tables = baseTables()
    tables.profiles[0].nodes_expire_at = '2027-02-20T12:00:00.000Z'
    const { db, calls } = fakeDb(tables, { asaas_contracts: { status: 'active' } })
    const paid = payment({ id: 'pay_1' })
    const d = deps(db, { pay_1: paid }, { now: () => DEZ })
    await processAsaasEvent(d, evt('e1', 'PAYMENT_CONFIRMED', 'pay_1'))
    expect(tables.asaas_contracts[0]).toMatchObject({ reversal_nodes_expire_at: '2027-02-20T12:00:00.000Z' })

    paid.status = 'REFUNDED'
    await processAsaasEvent(d, evt('e2', 'PAYMENT_REFUNDED', 'pay_1'))
    const grace = calls.filter(c => c.name === 'start_nodes_grace')
    expect(grace).toHaveLength(1)
    expect(grace[0].args).toEqual({ user_id_input: USER, grace_until: '2027-02-20T12:00:00.000Z' })
  })

  it('reversalNodesDeadline: o prazo guardado vence; sem ele, decide o início do contrato', () => {
    const saved = '2027-03-01T00:00:00.000Z'
    expect(reversalNodesDeadline({ starts_at: DEZ.toISOString(), reversal_nodes_expire_at: saved }, DEZ).toISOString()).toBe(saved)
    // Contrato de antes da vigência: os 90 dias de sempre, contados do estorno.
    expect(reversalNodesDeadline({ starts_at: NOW.toISOString() }, DEZ).toISOString())
      .toBe(new Date(DEZ.getTime() + 90 * 24 * 60 * 60 * 1000).toISOString())
    // Contrato novo: expira no estorno.
    expect(reversalNodesDeadline({ starts_at: DEZ.toISOString() }, DEZ).toISOString()).toBe(DEZ.toISOString())
    // Prazo guardado ilegível não vira NaN: cai na regra do contrato.
    expect(reversalNodesDeadline({ starts_at: DEZ.toISOString(), reversal_nodes_expire_at: 'lixo' }, DEZ).toISOString())
      .toBe(DEZ.toISOString())
  })
})

// ── Cron ─────────────────────────────────────────────────────────────────

describe('recarga mensal do anual do Asaas', () => {
  it('credita os meses 1 a 11 sem repetir e encerra no fim com 90 dias de saldo', async () => {
    const tables = baseTables()
    tables.asaas_contracts.push({
      id: 'ctr_1', user_id: USER, checkout_id: 'chk_annual', plan_id: 'essence', status: 'active',
      starts_at: '2026-12-03T15:00:00.000Z', ends_at: '2027-12-03T15:00:00.000Z',
    })
    const { db, calls } = fakeDb(tables)

    expect(await replenishAsaasContracts(db, new Date('2027-03-03T15:00:00Z'))).toEqual({ contracts: 1, grants: 3, ended: 0 })
    expect(await replenishAsaasContracts(db, new Date('2027-03-03T16:00:00Z'))).toEqual({ contracts: 1, grants: 0, ended: 0 })
    const keys = calls.filter(c => c.name === 'grant_plan_nodes').map(c => c.args.source_id_input)
    expect(new Set(keys)).toEqual(new Set([1, 2, 3].map(m => annualMonthKey('chk_annual', m))))
    expect(calls[0].args).toMatchObject({ amount: 800, kind_input: 'grant_renewal', source_input: 'asaas', plan_name: null })

    // Cron fora do ar do mês 4 em diante: no fim, recupera tudo e encerra.
    expect(await replenishAsaasContracts(db, new Date('2027-12-05T00:00:00Z'))).toEqual({ contracts: 1, grants: 8, ended: 1 })
    expect(tables.asaas_contracts[0]).toMatchObject({ status: 'ended', ended_at: '2027-12-03T15:00:00.000Z' })
    const grace = calls.filter(c => c.name === 'start_nodes_grace')
    expect(grace).toHaveLength(1)
    expect(grace[0].args).toEqual({ user_id_input: USER, grace_until: '2028-03-02T15:00:00.000Z' })

    expect(await replenishAsaasContracts(db, new Date('2027-12-06T00:00:00Z'))).toEqual({ contracts: 0, grants: 0, ended: 0 })
  })

  it('anual iniciado depois da vigência: no fim, o saldo do plano expira com o contrato', async () => {
    const tables = baseTables()
    tables.asaas_contracts.push({
      id: 'ctr_2', user_id: USER, checkout_id: 'chk_annual', plan_id: 'essence', status: 'active',
      starts_at: DEZ.toISOString(), ends_at: '2027-12-10T15:00:00.000Z',
    })
    const { db, calls } = fakeDb(tables)
    expect(await replenishAsaasContracts(db, new Date('2027-12-11T00:00:00Z'))).toEqual({ contracts: 1, grants: 11, ended: 1 })
    const grace = calls.filter(c => c.name === 'start_nodes_grace')
    expect(grace).toHaveLength(1)
    expect(grace[0].args).toEqual({ user_id_input: USER, grace_until: '2027-12-10T15:00:00.000Z' })
  })

  it('sem a tabela (antes da migration) não quebra o cron', async () => {
    const db = {
      from: () => ({ select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: null, error: { code: 'PGRST205' } }) }) }) }) }),
    } as unknown as SupabaseClient
    expect(await replenishAsaasContracts(db)).toEqual({ contracts: 0, grants: 0, ended: 0 })
  })
})
