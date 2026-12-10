// Processamento dos eventos do webhook do Asaas (app/api/asaas/webhook).
//
// Princípios, os mesmos do webhook do Stripe:
//  • só dinheiro confirmado libera produto. O corpo do evento não é a fonte:
//    a cobrança é relida na API antes de qualquer crédito;
//  • todo crédito passa por uma RPC idempotente (grant_plan_nodes ou
//    add_lumen_pack) com chave "asaas:…". Reentrega não soma duas vezes;
//  • falha de banco ou da API devolve `ok: false` → a rota responde 500 e o
//    Asaas reentrega. Evento que não é nosso ou não tem o que fazer → ok.
//
// Deps injetáveis para o teste; a rota passa as reais.

import { timingSafeEqual } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getPlanById, isCatalogSellablePlanId } from '@/lib/plans'
import {
  extraNodesExpiry,
  graceDeadline,
  isLegacyNodesRule,
  packExpiryArgs,
  referralNodesExpiry,
} from '@/lib/billing/nodes'
import type { AsaasInstallment, AsaasPayment } from './client'
import {
  annualGrantPrefix,
  annualMonthKey,
  annualRevokeKey,
  checkoutStatusFor,
  classifyAsaasEvent,
  contractPeriod,
  isPaidStatus,
  packKey,
  referralKey,
} from './contracts'

/** Compara o header `asaas-access-token` com o token cadastrado no webhook. */
export function isValidWebhookToken(received: string | null | undefined, expected: string | null | undefined): boolean {
  if (!received || !expected) return false
  const a = Buffer.from(received)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export interface AsaasEvent {
  id:        string
  event:     string
  paymentId: string | null
  checkoutId: string | null
}

/** Formato: { id: "evt_…", event: "PAYMENT_…", payment: {…} | checkout: {…} } */
export function parseAsaasEvent(body: unknown): AsaasEvent | null {
  if (!body || typeof body !== 'object') return null
  const b = body as { id?: unknown; event?: unknown; payment?: { id?: unknown } | null; checkout?: { id?: unknown } | null }
  if (typeof b.id !== 'string' || !b.id || typeof b.event !== 'string' || !b.event) return null
  const paymentId  = typeof b.payment?.id === 'string' ? b.payment.id : null
  const checkoutId = typeof b.checkout?.id === 'string' ? b.checkout.id : null
  return { id: b.id, event: b.event, paymentId, checkoutId }
}

interface CheckoutRow {
  id:            string
  user_id:       string
  product_type:  'plan' | 'extra'
  plan_id:       string | null
  pack_size:     number | null
  value_cents:   number
  status:        string
  attribution:   Record<string, string> | null
  payment_id:    string | null
  installment_id: string | null
  customer_id:   string | null
  paid_at:       string | null
}

export interface SubscriptionStartedInfo {
  userId:      string
  planId:      string
  valueCents:  number
  checkoutId:  string
  installments: number
  attribution: Record<string, string> | null
}

export interface ProcessDeps {
  db:             SupabaseClient
  getPayment:     (id: string) => Promise<AsaasPayment>
  getInstallment: (id: string) => Promise<AsaasInstallment>
  /** Funil (subscription_started). Best-effort: nunca deve lançar. */
  onSubscriptionStarted?: (info: SubscriptionStartedInfo) => Promise<void>
  now?: () => Date
}

export type ProcessResult = { ok: boolean; note: string }

const ok   = (note: string): ProcessResult => ({ ok: true, note })
const fail = (note: string): ProcessResult => ({ ok: false, note })

const CHECKOUT_COLUMNS =
  'id, user_id, product_type, plan_id, pack_size, value_cents, status, attribution, payment_id, installment_id, customer_id, paid_at'

async function loadCheckout(db: SupabaseClient, id: string): Promise<{ row: CheckoutRow | null; error: boolean }> {
  const { data, error } = await db.from('asaas_checkouts').select(CHECKOUT_COLUMNS).eq('id', id).maybeSingle()
  if (error) {
    console.error('[asaas webhook] leitura do checkout falhou:', error)
    return { row: null, error: true }
  }
  return { row: (data as CheckoutRow | null) ?? null, error: false }
}

export async function processAsaasEvent(deps: ProcessDeps, evt: AsaasEvent): Promise<ProcessResult> {
  const kind = classifyAsaasEvent(evt.event)
  if (kind === 'ignore') return ok(`evento ${evt.event} ignorado`)

  if (kind === 'checkout') return handleCheckoutEvent(deps, evt)

  if (!evt.paymentId) return ok(`${evt.event} sem cobrança`)

  // A fonte é a API, não o corpo: confere status e pega o checkout de origem.
  let payment: AsaasPayment
  try {
    payment = await deps.getPayment(evt.paymentId)
  } catch (err) {
    console.error(`[asaas webhook] falha ao reler a cobrança ${evt.paymentId}:`, err)
    return fail('api')
  }

  if (kind === 'paid') return handlePaid(deps, payment)
  return handleReversal(deps, payment, kind)
}

// ── Pagamento confirmado ─────────────────────────────────────────────────

async function handlePaid(deps: ProcessDeps, payment: AsaasPayment): Promise<ProcessResult> {
  const { db } = deps
  if (!isPaidStatus(payment.status)) {
    return ok(`cobrança ${payment.id} está ${payment.status} — nada a creditar`)
  }
  const checkoutId = payment.checkoutSession
  if (!checkoutId) {
    // Cobrança criada à mão no painel do Asaas, por exemplo.
    return ok(`cobrança ${payment.id} não veio de um checkout da SpaceNode`)
  }

  const { row, error } = await loadCheckout(db, checkoutId)
  if (error) return fail('db')
  if (!row) {
    console.error(`[asaas webhook] cobrança ${payment.id} paga num checkout desconhecido ${checkoutId}`)
    return ok('checkout desconhecido')
  }
  if (row.status === 'refunded' || row.status === 'chargeback') {
    return ok(`checkout ${row.id} já foi ${row.status}`)
  }

  // Próximas compras abrem o checkout com o cliente (nome, CPF, endereço).
  if (payment.customer) {
    await db.from('profiles')
      .update({ asaas_customer_id: payment.customer })
      .eq('id', row.user_id)
      .is('asaas_customer_id', null)
  }

  const now = (deps.now ?? (() => new Date()))()

  if (row.product_type === 'extra') {
    if (!row.pack_size) return ok('pack sem tamanho')
    // A partir da vigência da regra de dezembro/2026 o pack vale 12 meses;
    // antes, sem validade. Na reentrega a RPC devolve o pack que já existe.
    const { error: rpcErr } = await db.rpc('add_lumen_pack', {
      user_id_input:           row.user_id,
      pack_size_input:         row.pack_size,
      stripe_session_id_input: packKey(row.id),
      ...packExpiryArgs(extraNodesExpiry(now)),
    })
    if (rpcErr) {
      console.error('[asaas webhook] add_lumen_pack falhou:', rpcErr)
      return fail('db')
    }
    if (!(await markPaid(deps, row, payment))) return fail('db')
    console.log(`[asaas webhook] pack ${row.pack_size} creditado p/ user ${row.user_id} (checkout ${row.id})`)
    return ok('pack creditado')
  }

  // ── Plano anual ────────────────────────────────────────────────────────
  // Catálogo, não a vitrine: o checkout já foi aberto e pago; a flag do Motion
  // mudar no meio não pode deixar o Pix sem nodes.
  if (!isCatalogSellablePlanId(row.plan_id)) {
    console.error(`[asaas webhook] checkout ${row.id} com plano inválido: ${row.plan_id}`)
    return ok('plano inválido')
  }
  const plan = getPlanById(row.plan_id)!

  const contract = await ensureContract(deps, row, payment)
  if (!contract) return fail('db')
  if (contract.status !== 'active') return ok(`contrato do checkout ${row.id} está ${contract.status}`)

  const { data, error: grantErr } = await db.rpc('grant_plan_nodes', {
    user_id_input:   row.user_id,
    amount:          plan.nodes,
    plan_name:       plan.id,
    kind_input:      'grant_plan',
    source_id_input: annualMonthKey(row.id, 0),
    source_input:    'asaas',
  })
  if (grantErr) {
    console.error('[asaas webhook] grant_plan_nodes falhou:', grantErr)
    return fail('db')
  }
  const applied = (data as { applied?: boolean } | null)?.applied !== false

  if (!(await markPaid(deps, row, payment))) return fail('db')

  // Prêmio do indicador: idempotente pela chave, então roda em toda entrega
  // (se falhar depois do crédito, a reentrega ainda o concede).
  const { error: refErr } = await db.rpc('grant_referral_nodes', {
    referred_user_id_input: row.user_id,
    invoice_id_input:       referralKey(row.id),
    plan_input:             plan.id,
    ...packExpiryArgs(referralNodesExpiry(now)),
  })
  if (refErr) {
    console.error('[asaas webhook] grant_referral_nodes falhou:', refErr)
    return fail('db')
  }

  if (!applied) return ok(`anual do checkout ${row.id} já creditado`)

  console.log(
    `[asaas webhook] anual ${plan.id} ativado p/ user ${row.user_id} ` +
    `(+${plan.nodes} nodes, ${contract.installment_count}x, checkout ${row.id})`
  )
  await deps.onSubscriptionStarted?.({
    userId:       row.user_id,
    planId:       plan.id,
    valueCents:   row.value_cents,
    checkoutId:   row.id,
    installments: contract.installment_count,
    attribution:  row.attribution,
  })
  return ok('anual ativado')
}

interface ContractRow { id: string; status: string; installment_count: number }

/** Cria o contrato na primeira cobrança paga do checkout; depois só lê. */
async function ensureContract(deps: ProcessDeps, row: CheckoutRow, payment: AsaasPayment): Promise<ContractRow | null> {
  const { db } = deps
  const read = async () => {
    const { data, error } = await db.from('asaas_contracts')
      .select('id, status, installment_count')
      .eq('checkout_id', row.id)
      .maybeSingle()
    if (error) {
      console.error('[asaas webhook] leitura do contrato falhou:', error)
      return { contract: null, error: true }
    }
    return { contract: (data as ContractRow | null) ?? null, error: false }
  }

  const first = await read()
  if (first.error) return null
  if (first.contract) return first.contract

  let installmentCount = 1
  if (payment.installment) {
    try {
      installmentCount = (await deps.getInstallment(payment.installment)).installmentCount || 1
    } catch (err) {
      // Só informativo (o crédito não depende dele): não trava a ativação.
      console.warn('[asaas webhook] não consegui ler o parcelamento:', err)
    }
  }

  // O prazo que o saldo tinha ANTES da compra (de um cancelamento anterior).
  // O grant do anual logo abaixo o apaga; guardado no contrato, é a ele que um
  // estorno devolve a pessoa (handleReversal). Sem prazo (assinante ativo do
  // Stripe ou conta que nunca assinou), nada é gravado.
  const { data: before, error: pErr } = await db.from('profiles')
    .select('nodes_expire_at')
    .eq('id', row.user_id)
    .maybeSingle()
  if (pErr) {
    console.error('[asaas webhook] leitura do prazo do saldo falhou:', pErr)
    return null
  }
  const priorDeadline = (before as { nodes_expire_at?: string | null } | null)?.nodes_expire_at ?? null

  const { startsAt, endsAt } = contractPeriod((deps.now ?? (() => new Date()))())
  const { error } = await db.from('asaas_contracts').upsert({
    user_id:           row.user_id,
    checkout_id:       row.id,
    plan_id:           row.plan_id,
    installment_id:    payment.installment ?? null,
    installment_count: Math.min(12, Math.max(1, installmentCount)),
    value_cents:       row.value_cents,
    starts_at:         startsAt.toISOString(),
    ends_at:           endsAt.toISOString(),
    ...(priorDeadline ? { reversal_nodes_expire_at: priorDeadline } : {}),
  }, { onConflict: 'checkout_id', ignoreDuplicates: true })
  if (error) {
    console.error('[asaas webhook] criação do contrato falhou:', error)
    return null
  }
  const again = await read()
  return again.contract
}

async function markPaid(deps: ProcessDeps, row: CheckoutRow, payment: AsaasPayment): Promise<boolean> {
  const now = (deps.now ?? (() => new Date()))()
  const { error } = await deps.db.from('asaas_checkouts')
    .update({
      status:         'paid',
      paid_at:        row.paid_at ?? now.toISOString(),
      payment_id:     row.payment_id ?? payment.id,
      installment_id: row.installment_id ?? payment.installment ?? null,
      customer_id:    row.customer_id ?? payment.customer ?? null,
      updated_at:     now.toISOString(),
    })
    .eq('id', row.id)
    .in('status', ['pending', 'paid', 'expired', 'canceled'])
  if (error) {
    console.error('[asaas webhook] marcar checkout pago falhou:', error)
    return false
  }
  return true
}

// ── Estorno e chargeback ─────────────────────────────────────────────────
//
// O primeiro estorno ou chargeback de um checkout encerra o que ele vendeu.
// No 12x chegam 12 eventos (um por parcela): o primeiro age, os outros
// encontram o contrato já encerrado e saem sem fazer nada.
//
//  • Anual, nesta ordem:
//    1. saem do saldo os nodes que ESTE contrato creditou (mês 0 e os meses
//       do cron), até o que houver de saldo. O que a pessoa tinha antes da
//       compra fica: o assinante do mensal que passou para o anual e pediu o
//       arrependimento não perde o que já tinha pago no Stripe;
//    2. sem outra assinatura, o plano volta ao free e o que sobrou volta ao
//       prazo que tinha antes da compra (reversalNodesDeadline): o estorno
//       desfaz a compra, então devolve a pessoa à situação de antes;
//    3. só então o contrato é encerrado. Se 1 ou 2 falham, a reentrega do
//       Asaas acha o contrato ainda ativo e refaz tudo; as duas RPCs são
//       idempotentes (a chave da retirada e o LEAST do prazo).
//    Os packs avulsos não são tocados.
//  • Pack: o saldo restante do pack é zerado.
//
// Estorno parcial combinado com o cliente também encerra. Se a ideia era
// manter algo, o ajuste é manual (grant_plan_nodes com kind 'adjustment').

/**
 * Prazo do saldo que sobra num estorno do anual sem outra assinatura ativa.
 *
 * O estorno desfaz a compra, então a pessoa volta ao prazo de antes dela,
 * guardado em `reversal_nodes_expire_at`:
 *  • gravado na criação do contrato, quando a pessoa vinha de um cancelamento
 *    (o prazo que o grant do anual apagou);
 *  • ou gravado pelo webhook do Stripe, quando o mensal acabou durante o
 *    anual (o prazo que o fim do mensal teria dado, pela data de início dele).
 * É o caso do assinante do mensal que desligou a renovação, comprou o anual e
 * se arrependeu: se o mensal era de antes da vigência, ele recupera os 90 dias.
 * Se o mensal ainda está ativo, nem chega aqui (hasOtherActiveBilling) — o fim
 * dele, mais tarde, decide pela data de início dele.
 *
 * Sem nada guardado, a pessoa não tinha prazo correndo antes da compra (nunca
 * assinou). Aí vale a data de início do próprio contrato: antes da vigência,
 * os 90 dias de sempre; depois, o saldo do plano expira na hora.
 */
export function reversalNodesDeadline(
  contract: { starts_at?: string | null; reversal_nodes_expire_at?: string | null },
  now: Date,
): Date {
  const saved = contract.reversal_nodes_expire_at ? new Date(contract.reversal_nodes_expire_at) : null
  if (saved && Number.isFinite(saved.getTime())) return saved
  return isLegacyNodesRule(contract.starts_at) ? graceDeadline(now, now) : now
}

async function handleReversal(
  deps: ProcessDeps,
  payment: AsaasPayment,
  kind: 'refund' | 'chargeback',
): Promise<ProcessResult> {
  const { db } = deps
  const checkoutId = payment.checkoutSession
  if (!checkoutId) return ok(`estorno da cobrança ${payment.id}, que não veio de checkout`)

  const { row, error } = await loadCheckout(db, checkoutId)
  if (error) return fail('db')
  if (!row) return ok('checkout desconhecido')

  const status = kind === 'refund' ? 'refunded' : 'chargeback'
  const now = (deps.now ?? (() => new Date()))()

  if (row.product_type === 'plan') {
    const { data: contract, error: cErr } = await db.from('asaas_contracts')
      .select('id, status, starts_at, reversal_nodes_expire_at')
      .eq('checkout_id', row.id)
      .maybeSingle()
    if (cErr) {
      console.error('[asaas webhook] leitura do contrato falhou:', cErr)
      return fail('db')
    }
    if (contract?.status === 'active') {
      const { data: revoked, error: revErr } = await db.rpc('revoke_granted_plan_nodes', {
        user_id_input:    row.user_id,
        grant_key_prefix: annualGrantPrefix(row.id),
        revoke_key:       annualRevokeKey(row.id),
        source_input:     'asaas',
      })
      if (revErr) {
        console.error('[asaas webhook] revoke_granted_plan_nodes falhou:', revErr)
        return fail('db')
      }

      const still = await hasOtherActiveBilling(db, row.user_id, row.id)
      if (still === null) return fail('db')
      const deadline = reversalNodesDeadline(contract, now)
      if (!still) {
        const { error: graceErr } = await db.rpc('start_nodes_grace', {
          user_id_input: row.user_id,
          grace_until:   deadline.toISOString(),
        })
        if (graceErr) {
          console.error('[asaas webhook] start_nodes_grace falhou:', graceErr)
          return fail('db')
        }
      }

      const { error: endErr } = await db.from('asaas_contracts')
        .update({ status, ended_at: now.toISOString() })
        .eq('id', contract.id)
        .eq('status', 'active')
      if (endErr) {
        console.error('[asaas webhook] encerrar contrato falhou:', endErr)
        return fail('db')
      }
      const taken = (revoked as { revoked?: number } | null)?.revoked ?? 0
      console.warn(
        `[asaas webhook] ${kind === 'refund' ? 'ESTORNO' : 'CHARGEBACK'} do anual ` +
        `(checkout ${row.id}, user ${row.user_id}) — contrato encerrado, ${taken} nodes do contrato retirados` +
        (still
          ? ', usuário segue com outra assinatura'
          : `, plano voltou ao free e o saldo restante vale até ${deadline.toISOString()}`)
      )
    }
  } else {
    const { data: packs, error: packErr } = await db.from('lumen_packs')
      .update({ nodes_remaining: 0, status: 'expired' })
      .eq('user_id', row.user_id)
      .eq('stripe_session_id', packKey(row.id))
      .eq('status', 'active')
      .select('id')
    if (packErr) {
      console.error('[asaas webhook] zerar pack estornado falhou:', packErr)
      return fail('db')
    }
    if (packs && packs.length > 0) {
      console.warn(
        `[asaas webhook] ${kind === 'refund' ? 'ESTORNO' : 'CHARGEBACK'} de pack ` +
        `(checkout ${row.id}, user ${row.user_id}) — saldo restante do pack zerado`
      )
    }
  }

  const { error: upErr } = await db.from('asaas_checkouts')
    .update({ status, updated_at: now.toISOString() })
    .eq('id', row.id)
  if (upErr) {
    console.error('[asaas webhook] marcar checkout estornado falhou:', upErr)
    return fail('db')
  }
  return ok(`checkout ${row.id} ${status}`)
}

/** Segue assinante por outro caminho (Stripe ou outro contrato do Asaas)?
 *  null = o banco falhou. */
async function hasOtherActiveBilling(db: SupabaseClient, userId: string, exceptCheckoutId: string): Promise<boolean | null> {
  const [{ data: profile, error: pErr }, { data: contracts, error: cErr }] = await Promise.all([
    db.from('profiles').select('stripe_subscription_id').eq('id', userId).maybeSingle(),
    db.from('asaas_contracts').select('id').eq('user_id', userId).eq('status', 'active').neq('checkout_id', exceptCheckoutId).limit(1),
  ])
  if (pErr || cErr) {
    console.error('[asaas webhook] checagem de outra assinatura falhou:', pErr ?? cErr)
    return null
  }
  return Boolean(profile?.stripe_subscription_id) || (contracts?.length ?? 0) > 0
}

// ── Eventos do checkout ──────────────────────────────────────────────────
// O crédito vem dos eventos de cobrança. Aqui só se registra o fim de um
// checkout não pago (o "pago" é marcado junto com o crédito, em markPaid).

async function handleCheckoutEvent(deps: ProcessDeps, evt: AsaasEvent): Promise<ProcessResult> {
  const status = checkoutStatusFor(evt.event)
  if (!evt.checkoutId || status === null || status === 'paid') return ok(`${evt.event} registrado`)
  const { error } = await deps.db.from('asaas_checkouts')
    .update({ status, updated_at: (deps.now ?? (() => new Date()))().toISOString() })
    .eq('id', evt.checkoutId)
    .eq('status', 'pending')
  if (error) {
    console.error('[asaas webhook] atualizar checkout falhou:', error)
    return fail('db')
  }
  return ok(`checkout ${evt.checkoutId} ${status}`)
}
