import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { BLOCOS3D_ENGINES, BLOCOS3D_QUALITY_ORDER } from '@/lib/blocos3d/config'
import { engineAvailable } from '@/lib/blocos3d/provider'
import type { Blocos3DQuality } from '@/lib/blocos3d/types'
import { canUseBlocos3D3 } from '@/lib/blocos3d3/access'
import { isV3 } from '@/lib/blocos3d3/view'
import Blocos3DClient from './Blocos3DClient'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default async function Blocos3DPage({
  searchParams,
}: {
  searchParams: Promise<{ job?: string; classico?: string }>
}) {
  const sp = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const admin = createAdminClient()
  const job = typeof sp.job === 'string' && UUID_RE.test(sp.job) ? sp.job : undefined

  // Blocos 3D 3.0 ligado para esta conta: o menu e o Histórico caem nele.
  // ?classico=1 fica no clássico; um job do clássico também abre aqui.
  if (sp.classico !== '1' && await canUseBlocos3D3(admin, { id: user.id, email: user.email })) {
    if (!job) redirect('/app/blocos-3d-3')
    const { data } = await supabase.from('blocos3d_jobs').select('options').eq('id', job).maybeSingle()
    if (isV3(data?.options)) redirect(`/app/blocos-3d-3?job=${job}`)
  }

  // Saldo da bolsa (dono do workspace) — é dele que a geração debita.
  const balance = await getPayerBalance(admin, user.id)

  // Disponibilidade real por tier (as keys dos providers são server-only).
  const engineAvailability = Object.fromEntries(
    BLOCOS3D_QUALITY_ORDER.map(q => [q, engineAvailable(BLOCOS3D_ENGINES[q])]),
  ) as Record<Blocos3DQuality, boolean>

  return (
    <Blocos3DClient
      initialCredits={balance.totalBalance}
      engineAvailability={engineAvailability}
      initialJobId={job}
    />
  )
}
