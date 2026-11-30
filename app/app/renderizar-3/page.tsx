import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { canUseRender3 } from '@/lib/render3/access'
import { RENDER3_QUALITIES, RENDER3_QUALITY_ORDER } from '@/lib/render3/config'
import Render3Client, { type Render3QualityView } from './Render3Client'

// Renderizar 3.0 — interno até o lançamento (RENDER3_ENABLED + equipe).
// Para todo o resto a página não existe.
export default async function Renderizar3Page() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const admin = createAdminClient()
  if (!(await canUseRender3(admin, { id: user.id, email: user.email }))) notFound()

  const balance = await getPayerBalance(admin, user.id)
  // Só o que a UI precisa — endpoint e custo em US$ ficam no servidor.
  const qualities: Render3QualityView[] = RENDER3_QUALITY_ORDER.map(id => {
    const q = RENDER3_QUALITIES[id]
    return { id, name: q.name, description: q.description, nodes: q.nodes, options: q.options }
  })

  return <Render3Client initialCredits={balance.totalBalance} qualities={qualities} />
}
