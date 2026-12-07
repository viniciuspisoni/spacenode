import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { canUseBlocos3D3 } from '@/lib/blocos3d3/access'
import { BLOCOS3D3_NODES } from '@/lib/blocos3d3/config'
import Blocos3D3Client from './Blocos3D3Client'

// Blocos 3D 3.0 — aberto a todo usuário logado com BLOCOS3D3_ENABLED=1
// (lib/blocos3d3/access). Sem acesso, a página não existe.
export default async function Blocos3D3Page({
  searchParams,
}: {
  searchParams: Promise<{ job?: string }>
}) {
  const sp = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const admin = createAdminClient()
  if (!(await canUseBlocos3D3(admin, { id: user.id, email: user.email }))) notFound()

  const balance = await getPayerBalance(admin, user.id)
  // Só os nodes: motor e custo em US$ ficam no servidor.
  return (
    <Blocos3D3Client
      initialCredits={balance.totalBalance}
      nodes={BLOCOS3D3_NODES}
      initialJobId={typeof sp.job === 'string' ? sp.job : undefined}
    />
  )
}
