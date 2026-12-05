import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { canUsePlan3 } from '@/lib/plan3/access'
import PlantaHumanizadaClient from './PlantaHumanizadaClient'

export const metadata = {
  title: 'Planta Humanizada — SpaceNode',
}

export default async function PlantaHumanizadaPage({
  searchParams,
}: {
  searchParams: Promise<{ classico?: string }>
}) {
  const sp = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const admin = createAdminClient()
  // Planta Humanizada 3.0 ligada para esta conta: o menu cai nela.
  // ?classico=1 fica aqui. O plugin do SketchUp segue na rota clássica.
  const plan3 = await canUsePlan3(admin, { id: user.id, email: user.email })
  if (plan3 && sp.classico !== '1') redirect('/app/planta-humanizada-3')

  // Saldo da bolsa (dono do workspace) — é dele que a geração debita.
  const balance = await getPayerBalance(admin, user.id)

  return <PlantaHumanizadaClient initialCredits={balance.totalBalance} plan3Enabled={plan3} />
}
