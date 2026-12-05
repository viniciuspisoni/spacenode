// Cliente da API do Asaas (https://docs.asaas.com), só no servidor.
//
// Regras deste arquivo:
//  • a chave nunca sai daqui: não vai para log, erro nem resposta;
//  • nunca recebe número de cartão. O cartão é digitado na página do Asaas
//    (checkout hospedado), então a SpaceNode fica fora do escopo PCI;
//  • sandbox ou produção por ASAAS_ENV, e a chave tem que bater com o
//    ambiente. Uma chave de produção num preview (ou o contrário) é recusada
//    antes de qualquer chamada.

import 'server-only'

export type AsaasEnv = 'sandbox' | 'production'

const BASE_URL: Record<AsaasEnv, string> = {
  sandbox:    'https://api-sandbox.asaas.com/v3',
  production: 'https://api.asaas.com/v3',
}

export function asaasEnv(): AsaasEnv {
  return process.env.ASAAS_ENV === 'production' ? 'production' : 'sandbox'
}

/** Erro da API com o que o Asaas devolveu em `errors` (sem a chave). */
export class AsaasApiError extends Error {
  readonly status: number
  readonly errors: { code?: string; description?: string }[]
  constructor(status: number, errors: { code?: string; description?: string }[], route: string) {
    const first = errors[0]?.description ?? 'sem descrição'
    super(`Asaas ${status} em ${route}: ${first}`)
    this.name = 'AsaasApiError'
    this.status = status
    this.errors = errors
  }
}

function apiKey(env: AsaasEnv): string | null {
  // Local: o .env.local já tem a chave do sandbox com o nome do script de
  // protótipo (scripts/asaas-sandbox.mjs). Na Vercel, ASAAS_API_KEY.
  const key = process.env.ASAAS_API_KEY ||
    (env === 'sandbox' ? process.env.ASAAS_SANDBOX_API_KEY : undefined)
  if (!key) return null
  // As chaves novas trazem o ambiente no nome ($aact_prod_… / $aact_hmlg_…).
  if (env === 'sandbox' && key.includes('_prod_')) {
    throw new Error('[asaas] chave de PRODUÇÃO com ASAAS_ENV=sandbox — recusado')
  }
  if (env === 'production' && key.includes('_hmlg_')) {
    throw new Error('[asaas] chave do SANDBOX com ASAAS_ENV=production — recusado')
  }
  return key
}

/** Tem chave para o ambiente atual? (não valida a chave na API) */
export function isAsaasConfigured(): boolean {
  try {
    return apiKey(asaasEnv()) !== null
  } catch {
    return false
  }
}

export async function asaasRequest<T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  route: string,
  body?: unknown,
): Promise<T> {
  const env = asaasEnv()
  const key = apiKey(env)
  if (!key) throw new Error('[asaas] falta ASAAS_API_KEY')

  const res = await fetch(BASE_URL[env] + route, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'User-Agent':   'SpaceNode',
      access_token:   key,
    },
    body:   body === undefined ? undefined : JSON.stringify(body),
    cache:  'no-store',
    signal: AbortSignal.timeout(15_000),
  })

  const text = await res.text()
  let data: unknown = null
  try { data = text ? JSON.parse(text) : null } catch { data = null }

  if (!res.ok) {
    const errors = (data as { errors?: { code?: string; description?: string }[] } | null)?.errors ?? []
    throw new AsaasApiError(res.status, errors, `${method} ${route.split('?')[0]}`)
  }
  return data as T
}

// ── Tipos usados pela SpaceNode (subconjunto do que a API devolve) ────────

export interface AsaasCheckoutCreated {
  id:     string
  link:   string
  status: 'ACTIVE' | 'CANCELED' | 'EXPIRED' | 'PAID'
}

export type AsaasPaymentStatus =
  | 'PENDING' | 'RECEIVED' | 'CONFIRMED' | 'OVERDUE' | 'REFUNDED'
  | 'RECEIVED_IN_CASH' | 'REFUND_REQUESTED' | 'REFUND_IN_PROGRESS'
  | 'CHARGEBACK_REQUESTED' | 'CHARGEBACK_DISPUTE' | 'AWAITING_CHARGEBACK_REVERSAL'
  | 'DUNNING_REQUESTED' | 'DUNNING_RECEIVED' | 'AWAITING_RISK_ANALYSIS'

export interface AsaasPayment {
  id:                 string
  customer:           string | null
  status:             AsaasPaymentStatus
  billingType:        string
  value:              number
  netValue?:          number | null
  /** Id do checkout hospedado que gerou a cobrança. É o que liga a venda ao
   *  usuário: o `externalReference` vem vazio nas parcelas. */
  checkoutSession?:   string | null
  installment?:       string | null
  installmentNumber?: number | null
  /** Assinatura dona da cobrança (Fase 2: o mensal). Só vem nas cobranças
   *  geradas por uma assinatura. */
  subscription?:      string | null
  externalReference?: string | null
  paymentDate?:       string | null
  confirmedDate?:     string | null
  /** Vencimento (AAAA-MM-DD). No mensal, é o dia do ciclo. */
  dueDate?:           string | null
  /** Vencimento original, se alguém mudou o vencimento depois. É ele que
   *  identifica o ciclo do mensal (subscriptionCycleKey). */
  originalDueDate?:   string | null
  /** Página da fatura no Asaas: é onde o cliente paga uma cobrança em aberto
   *  com outro cartão. */
  invoiceUrl?:        string | null
  transactionReceiptUrl?: string | null
  /** Só os 4 últimos dígitos e a bandeira. O número nunca passa por aqui. */
  creditCard?:        { creditCardNumber?: string | null; creditCardBrand?: string | null } | null
  deleted?:           boolean
}

/** Assinatura do Asaas (subconjunto). Status: ACTIVE, INACTIVE ou EXPIRED. */
export interface AsaasSubscription {
  id:               string
  customer:         string | null
  status:           'ACTIVE' | 'INACTIVE' | 'EXPIRED' | string
  billingType:      string
  cycle:            string
  value:            number
  nextDueDate?:     string | null
  /** Checkout hospedado que criou a assinatura. Liga a assinatura ao usuário,
   *  como o `checkoutSession` das cobranças. */
  checkoutSession?: string | null
  deleted?:         boolean
}

interface AsaasList<T> {
  data:     T[]
  hasMore?: boolean
}

export interface AsaasInstallment {
  id:               string
  installmentCount: number
  value:            number
}

export function getPayment(id: string): Promise<AsaasPayment> {
  return asaasRequest<AsaasPayment>('GET', `/payments/${encodeURIComponent(id)}`)
}

export function getInstallment(id: string): Promise<AsaasInstallment> {
  return asaasRequest<AsaasInstallment>('GET', `/installments/${encodeURIComponent(id)}`)
}

export function getSubscription(id: string): Promise<AsaasSubscription> {
  return asaasRequest<AsaasSubscription>('GET', `/subscriptions/${encodeURIComponent(id)}`)
}

/**
 * Apaga a assinatura no Asaas. Para de gerar cobranças e apaga as pendentes e
 * vencidas (as pagas ficam). Não tem volta: reativar é um checkout novo.
 * Assinatura que já não existe (404) conta como apagada.
 */
export async function deleteSubscription(id: string): Promise<void> {
  try {
    await asaasRequest<{ deleted: boolean }>('DELETE', `/subscriptions/${encodeURIComponent(id)}`)
  } catch (err) {
    if (err instanceof AsaasApiError && err.status === 404) return
    throw err
  }
}

/** Cobranças já geradas de uma assinatura, da mais nova para a mais velha. */
export async function listSubscriptionPayments(id: string, limit = 24): Promise<AsaasPayment[]> {
  const res = await asaasRequest<AsaasList<AsaasPayment>>(
    'GET', `/subscriptions/${encodeURIComponent(id)}/payments?limit=${limit}`,
  )
  return [...(res?.data ?? [])].sort((a, b) =>
    String(b.originalDueDate ?? b.dueDate ?? '').localeCompare(String(a.originalDueDate ?? a.dueDate ?? '')))
}
