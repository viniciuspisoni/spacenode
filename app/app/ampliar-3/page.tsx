import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { canUseUpscale3 } from '@/lib/upscale3/access'
import { UPSCALE3_NODES } from '@/lib/upscale3/config'
import Ampliar3Client from './Ampliar3Client'

// Ampliar 3.0 — aberto a todo usuário logado enquanto UPSCALE3_ENABLED=1
// (lib/upscale3/access). Com a chave desligada, a página não existe.
export default async function Ampliar3Page({
  searchParams,
}: {
  searchParams: Promise<{ source?: string }>
}) {
  const sp = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const admin = createAdminClient()
  if (!(await canUseUpscale3(admin, { id: user.id, email: user.email }))) notFound()

  const balance = await getPayerBalance(admin, user.id)
  // Só os nodes: motor e custo em US$ ficam no servidor.
  return <Ampliar3Client initialCredits={balance.totalBalance} nodes={UPSCALE3_NODES} sourceUrl={sp.source} />
}
