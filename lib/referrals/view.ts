// Parcerias 3.0 — regras puras da tela de indicações (sem rede e sem banco).
//
// A tela precisa dizer o mesmo que o webhook faz:
//   • o prêmio por pagamento é o da RPC grant_referral_nodes, inclusive o valor
//     fixo de 200 das parcerias antigas (referrals.reward_override_nodes);
//   • "assinando" é ter assinatura de verdade (Stripe com id gravado ou anual
//     do Asaas ativo), não só profiles.plan pago: cortesia não gera prêmio;
//   • os prêmios viram pacotes extras (lumen_packs, source_type 'referral') e
//     seguem a validade deles. 'infinity' no banco = sem vencimento.

import { getPlanById, isPaidPlanId } from '@/lib/plans'

/** Prêmio por plano na RPC grant_referral_nodes. */
export const REFERRAL_REWARDS = { essence: 200, pro: 400, studio: 800 } as const

/** Planos que a RPC aceita quando a indicação tem o valor fixo de 200. */
const OVERRIDE_PLANS = new Set(['starter', 'essence', 'pro', 'studio', 'office'])

/** Nodes que o próximo pagamento deste plano gera para quem indicou. */
export function referralReward(plan: string | null | undefined, override?: number | null): number {
  if (override === 200 && plan && OVERRIDE_PLANS.has(plan)) return 200
  return REFERRAL_REWARDS[plan as keyof typeof REFERRAL_REWARDS] ?? 0
}

export type ReferralStatus = 'paying' | 'no_reward' | 'ended' | 'waiting'

export const REFERRAL_STATUS_LABEL: Record<ReferralStatus, string> = {
  paying: 'Assinando',
  no_reward: 'Plano sem prêmio',
  ended: 'Assinatura encerrada',
  waiting: 'Aguardando assinatura',
}

/**
 * Situação de uma indicação.
 * `subscribed`: a conta indicada tem assinatura paga ativa (ver isSubscribed).
 * `payments`: quantos prêmios esta indicação já gerou.
 */
export function referralStatus(input: { reward: number; subscribed: boolean; payments: number }): ReferralStatus {
  if (input.subscribed) return input.reward > 0 ? 'paying' : 'no_reward'
  return input.payments > 0 ? 'ended' : 'waiting'
}

/** Stripe: id da assinatura gravado e plano pago (o webhook apaga o id no fim).
 * Asaas: contrato anual ativo. Mesma regra de lib/billing/paying.ts. */
export function isSubscribed(profile: { plan?: string | null; stripe_subscription_id?: string | null } | undefined, hasAnnualContract: boolean): boolean {
  if (hasAnnualContract) return true
  if (!profile) return false
  return typeof profile.stripe_subscription_id === 'string' && profile.stripe_subscription_id.length > 0 && isPaidPlanId(profile.plan)
}

/** "a***@gmail.com": quem indicou vê só o bastante para reconhecer a conta. */
export function maskedEmail(email: string | null | undefined): string {
  if (!email) return 'Conta indicada'
  const at = email.lastIndexOf('@')
  const name = email.slice(0, at)
  const domain = email.slice(at + 1)
  if (at < 1 || !domain) return 'Conta indicada'
  return `${name[0]}***@${domain}`
}

// ── Prêmios recebidos ─────────────────────────────────────────────────────

export interface RewardPack {
  referredUserId: string | null
  nodes: number
  remaining: number
  status: string
  receivedAt: string
  /** ISO; null quando o pacote não vence ('infinity' no banco). */
  expiresAt: string | null
}

/** O PostgREST devolve 'infinity' para timestamptz sem fim. */
export function parseExpiry(value: string | null | undefined): string | null {
  if (!value) return null
  const t = Date.parse(value)
  return Number.isFinite(t) ? new Date(t).toISOString() : null
}

export type RewardState = 'available' | 'used' | 'expired'

export function rewardState(pack: Pick<RewardPack, 'remaining' | 'status' | 'expiresAt'>, now: Date): RewardState {
  if (pack.expiresAt && Date.parse(pack.expiresAt) <= now.getTime()) return 'expired'
  if (pack.remaining <= 0 || pack.status !== 'active') return 'used'
  return 'available'
}

export function summarizeRewards(packs: RewardPack[], now: Date) {
  let earned = 0
  let available = 0
  let nextExpiry: string | null = null
  for (const pack of packs) {
    earned += pack.nodes
    if (rewardState(pack, now) !== 'available') continue
    available += pack.remaining
    if (pack.expiresAt && (!nextExpiry || pack.expiresAt < nextExpiry)) nextExpiry = pack.expiresAt
  }
  return { earned, available, nextExpiry }
}

// ── Formatação (datas no fuso de Brasília: o servidor roda em UTC) ────────

export const num = (n: number) => n.toLocaleString('pt-BR')

export function plural(n: number, one: string, many: string): string {
  return `${num(n)} ${n === 1 ? one : many}`
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return '—'
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short' }).format(t)
}

/** Nome do plano para a tela ("Pro"); null fora dos planos pagos. */
export function planName(plan: string | null | undefined): string | null {
  return isPaidPlanId(plan) ? getPlanById(plan)?.name ?? null : null
}

/** A tabela de prêmios com o nome de cada plano, na ordem do mais barato. */
export function referralLadder(): { name: string; nodes: number }[] {
  return (Object.keys(REFERRAL_REWARDS) as (keyof typeof REFERRAL_REWARDS)[])
    .map(plan => ({ name: planName(plan) ?? plan, nodes: REFERRAL_REWARDS[plan] }))
}

/** "200 no Essence, 400 no Pro e 800 no Studio". */
export function ladderSentence(): string {
  const parts = referralLadder().map(r => `${num(r.nodes)} no ${r.name}`)
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} e ${parts[parts.length - 1]}` : parts.join('')
}

// ── Faixa no Dashboard ────────────────────────────────────────────────────

/** "Agora não" na faixa de Parcerias do Dashboard: lido no servidor, para a
 * faixa não aparecer e sumir depois de carregar. Preferência de interface. */
export const REFERRAL_BAND_COOKIE = 'spn_parcerias_dash'
export const REFERRAL_BAND_SNOOZE_DAYS = 90

/**
 * A faixa aparece para quem já viu uma imagem pronta (sabe o que está
 * indicando) e usa a própria conta. Membro do escritório de outra pessoa
 * fica de fora: o prêmio cairia na conta pessoal, que ele não usa enquanto
 * gera pelo saldo do escritório.
 */
export function showReferralBand(input: { hasResult: boolean; ownAccount: boolean; snoozed: boolean }): boolean {
  return input.hasResult && input.ownAccount && !input.snoozed
}

// ── Compartilhar ──────────────────────────────────────────────────────────

/** Link público de indicação. `base` vem de NEXT_PUBLIC_APP_URL. */
export function referralUrl(base: string | null | undefined, userId: string): string {
  const origin = (base || 'https://spacenode.app').trim().replace(/\/+$/, '')
  return `${origin}/r/${userId}`
}

/** O link sem o protocolo, para caber na tela. */
export function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//, '')
}

export function shareMessage(url: string): string {
  return `Uso a SpaceNode para gerar imagens dos meus projetos. Se quiser testar, crie sua conta por este link: ${url}`
}

export function whatsappHref(url: string): string {
  return `https://wa.me/?text=${encodeURIComponent(shareMessage(url))}`
}
