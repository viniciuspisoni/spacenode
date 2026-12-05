import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { canUsePlan3 } from '@/lib/plan3/access'
import { plan3Nodes } from '@/lib/plan3/config'
import Plan3Client from './Plan3Client'

export const metadata = {
  title: 'Planta Humanizada 3.0 — SpaceNode',
}

// Planta Humanizada 3.0 — fechada até o dono aprovar o motor no bench
// (PLAN3_ENABLED + equipe, lib/plan3/access). Para todo o resto não existe.
export default async function PlantaHumanizada3Page() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const admin = createAdminClient()
  if (!(await canUsePlan3(admin, { id: user.id, email: user.email }))) notFound()

  const balance = await getPayerBalance(admin, user.id)
  // Só os nodes: motor e custo em US$ ficam no servidor.
  return <Plan3Client initialCredits={balance.totalBalance} nodes={plan3Nodes()} />
}
