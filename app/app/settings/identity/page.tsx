// /app/settings/identity — Identidade do escritório.

import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { redirect } from 'next/navigation'
import { IdentityEditor } from '@/components/spaces/IdentityEditor'
import { hasWhiteLabel, type PlanId } from '@/lib/plans'
import { getPlanDisplayName } from '@/lib/plan-display'
import { signStorageUrl } from '@/lib/storage/signed'
import type { ArchitectIdentity } from '@/lib/spaces/types'

export default async function IdentityPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const [identityRes, profRes] = await Promise.all([
    supabase.from('architect_identity').select('*').eq('user_id', user.id).maybeSingle(),
    supabase.from('profiles').select('plan').eq('id', user.id).single(),
  ])

  const rawIdentity = (identityRes.data ?? null) as ArchitectIdentity | null
  // Assina logo_url server-side antes de passar pro client (bucket privado após o flip).
  const identity: ArchitectIdentity | null = rawIdentity
    ? { ...rawIdentity, logo_url: await signStorageUrl(createAdminClient(), rawIdentity.logo_url) }
    : null
  const planId   = (profRes.data?.plan as PlanId | undefined) ?? 'free'
  // White-label disponível em Pro/Studio/Office; Essence, Starter e free não têm.
  const whiteLabelAllowed = hasWhiteLabel(planId)

  // Layout 3.0 (painel + palco), como o Renderizar e o Ampliar: o <main> do
  // shell já é flex, então o editor ocupa a tela direto. A prévia do link do
  // cliente continua CLARA de propósito — simula o que o cliente vê.
  return (
    <IdentityEditor
      initialIdentity={identity}
      planId={planId}
      planName={getPlanDisplayName(planId)}
      whiteLabelAllowed={whiteLabelAllowed}
    />
  )
}
