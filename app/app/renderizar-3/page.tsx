import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { canUseRender3 } from '@/lib/render3/access'
import { RENDER3_DEFAULT_ENGINE, RENDER3_ENGINES, RENDER3_ENGINE_ORDER } from '@/lib/render3/config'
import Render3Client, { type Render3EngineView } from './Render3Client'

// Renderizar 3.0 — fechado até o lançamento (RENDER3_ENABLED + equipe).
// Para todo o resto a página não existe.
export default async function Renderizar3Page() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const admin = createAdminClient()
  if (!(await canUseRender3(admin, { id: user.id, email: user.email }))) notFound()

  const balance = await getPayerBalance(admin, user.id)
  // Só o que a UI precisa — endpoint e custo em US$ ficam no servidor.
  const engines: Render3EngineView[] = RENDER3_ENGINE_ORDER.map(id => {
    const e = RENDER3_ENGINES[id]
    return { id, name: e.name, description: e.description, nodes: e.nodes, options: e.variants.length }
  })

  return <Render3Client initialCredits={balance.totalBalance} engines={engines} defaultEngine={RENDER3_DEFAULT_ENGINE} />
}
