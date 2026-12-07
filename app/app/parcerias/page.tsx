// /app/parcerias — Parcerias 3.0. Só busca dados; a apresentação está em
// _components/ParceriasView, para a tela poder ser montada sem sessão na
// verificação. As regras (prêmio, situação, validade) estão em
// lib/referrals/view.ts, com testes em tests/referrals.test.ts.

import { redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { EXTRA_NODES_VALIDITY_MONTHS, NODES_RULE_EFFECTIVE_LABEL, referralNodesExpiry } from '@/lib/billing/nodes'
import {
  REFERRAL_REWARDS, isSubscribed, maskedEmail, parseExpiry, planName, referralReward, referralStatus,
  referralUrl, rewardState, summarizeRewards, type RewardPack,
} from '@/lib/referrals/view'
import ParceriasView, { type ReferralItem, type RewardItem } from './_components/ParceriasView'

export const dynamic = 'force-dynamic'

type ReferralRow = { referred_user_id: string; created_at: string; reward_override_nodes?: number | null }
type ProfileRow = { id: string; email: string | null; plan: string | null; stripe_subscription_id: string | null }
type PackRow = {
  id: string
  referred_user_id: string | null
  nodes_initial: number
  nodes_remaining: number
  status: string
  purchased_at: string
  expires_at: string | null
}

/** Banco sem a coluna do valor fixo (ambiente que não recebeu a migration de
 * 03/12/2026): lê sem ela em vez de a tela cair. */
async function listReferrals(admin: SupabaseClient, userId: string): Promise<ReferralRow[]> {
  const query = (columns: string) => admin.from('referrals')
    .select(columns)
    .eq('referrer_user_id', userId)
    .order('created_at', { ascending: false })
  let result = await query('referred_user_id, created_at, reward_override_nodes')
  if (result.error?.code === '42703') result = await query('referred_user_id, created_at')
  if (result.error) console.error('[parcerias] leitura das indicações falhou:', result.error)
  return (result.data ?? []) as unknown as ReferralRow[]
}

export default async function ParceriasPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const admin = createAdminClient()
  const now = new Date()

  const [referrals, packsResult] = await Promise.all([
    listReferrals(admin, user.id),
    admin.from('lumen_packs')
      .select('id, referred_user_id, nodes_initial, nodes_remaining, status, purchased_at, expires_at')
      .eq('user_id', user.id)
      .eq('source_type', 'referral')
      .order('purchased_at', { ascending: false }),
  ])

  const ids = referrals.map(row => row.referred_user_id)
  const packIds = (packsResult.data ?? []).map(row => (row as PackRow).referred_user_id).filter((id): id is string => !!id)
  const profileIds = [...new Set([...ids, ...packIds])]

  // Assinando = assinatura do Stripe gravada ou anual do Asaas ativo (a mesma
  // regra de lib/billing/paying.ts). Plano pago sem pagamento não gera prêmio.
  const [profilesResult, contractsResult] = await Promise.all([
    profileIds.length
      ? admin.from('profiles').select('id, email, plan, stripe_subscription_id').in('id', profileIds)
      : Promise.resolve({ data: [] }),
    ids.length
      ? admin.from('asaas_contracts').select('user_id')
          .in('user_id', ids)
          .eq('status', 'active')
          .gt('ends_at', now.toISOString())
      : Promise.resolve({ data: [] }),
  ])

  const profiles = new Map(((profilesResult.data ?? []) as ProfileRow[]).map(p => [p.id, p]))
  const annual = new Set(((contractsResult.data ?? []) as { user_id: string }[]).map(c => c.user_id))

  const packs: (RewardPack & { id: string })[] = ((packsResult.data ?? []) as PackRow[]).map(row => ({
    id: row.id,
    referredUserId: row.referred_user_id,
    nodes: row.nodes_initial,
    remaining: row.nodes_remaining,
    status: row.status,
    receivedAt: row.purchased_at,
    expiresAt: parseExpiry(row.expires_at),
  }))
  const packsByReferred = new Map<string, RewardPack[]>()
  for (const pack of packs) {
    if (!pack.referredUserId) continue
    packsByReferred.set(pack.referredUserId, [...(packsByReferred.get(pack.referredUserId) ?? []), pack])
  }

  const items: ReferralItem[] = referrals.map(row => {
    const id = row.referred_user_id
    const profile = profiles.get(id)
    const history = packsByReferred.get(id) ?? []
    const override = row.reward_override_nodes ?? null
    const reward = referralReward(profile?.plan, override)
    const status = referralStatus({ reward, subscribed: isSubscribed(profile, annual.has(id)), payments: history.length })
    return {
      id,
      who: maskedEmail(profile?.email),
      createdAt: row.created_at,
      status,
      plan: status === 'paying' || status === 'no_reward' ? planName(profile?.plan) : null,
      reward: status === 'paying' ? reward : 0,
      fixed: status === 'paying' && override === 200,
      payments: history.length,
      received: history.reduce((sum, pack) => sum + pack.nodes, 0),
      lastPaymentAt: history[0]?.receivedAt ?? null,
    }
  })

  const rewards: RewardItem[] = packs.map(pack => ({
    id: pack.id,
    who: pack.referredUserId ? maskedEmail(profiles.get(pack.referredUserId)?.email) : 'Conta removida',
    receivedAt: pack.receivedAt,
    nodes: pack.nodes,
    remaining: pack.remaining,
    expiresAt: pack.expiresAt,
    state: rewardState(pack, now),
  }))

  const validity = referralNodesExpiry(now)

  return (
    <ParceriasView
      url={referralUrl(process.env.NEXT_PUBLIC_APP_URL, user.id)}
      items={items}
      rewards={rewards}
      summary={summarizeRewards(packs, now)}
      ladder={(Object.keys(REFERRAL_REWARDS) as (keyof typeof REFERRAL_REWARDS)[]).map(plan => ({
        name: planName(plan) ?? plan,
        nodes: REFERRAL_REWARDS[plan],
      }))}
      validity={validity ? { months: EXTRA_NODES_VALIDITY_MONTHS, since: NODES_RULE_EFFECTIVE_LABEL } : null}
    />
  )
}
