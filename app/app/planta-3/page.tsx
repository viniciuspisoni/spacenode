import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { canUsePlanta3 } from '@/lib/planta3/access'
import { PLANTA3_DEFAULT_ENGINE, PLANTA3_ENGINES, PLANTA3_ENGINE_ORDER, planta3Nodes } from '@/lib/planta3/config'
import PlantaHumanizadaClient, { type Planta3EngineView } from '../apresentar/planta-humanizada/PlantaHumanizadaClient'

export const metadata = {
  title: 'Planta Humanizada 3.0 — SpaceNode',
}

// Planta Humanizada 3.0 — fechada até a avaliação cega escolher o motor
// padrão (PLANTA3_ENABLED + equipe). Para todo o resto a página não existe.
// Fica fora de /app/apresentar/planta-humanizada de propósito: a página web
// da 2.x está sendo aposentada (lib/nav/modules-config, prefixo redireciona),
// e o 3.0 não pode herdar esse redirecionamento.
export default async function Planta3Page() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const admin = createAdminClient()
  if (!(await canUsePlanta3(admin, { id: user.id, email: user.email }))) notFound()

  const balance = await getPayerBalance(admin, user.id)
  // Só nome e preço chegam ao cliente; endpoint e custo em US$ ficam no servidor.
  const engines: Planta3EngineView[] = PLANTA3_ENGINE_ORDER.map(id => ({
    id, name: PLANTA3_ENGINES[id].name, nodes: planta3Nodes(id),
  }))

  return (
    <PlantaHumanizadaClient
      initialCredits={balance.totalBalance}
      planta3={{ engines, defaultEngine: PLANTA3_DEFAULT_ENGINE }}
    />
  )
}
