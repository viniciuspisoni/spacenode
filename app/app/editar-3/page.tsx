import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { canUseEdit3 } from '@/lib/edit3/access'
import Edit3Client from './Edit3Client'

// Editar 3.0 — fechado até o lançamento (EDIT3_ENABLED + equipe).
// Para todo o resto a página não existe.
export default async function Editar3Page({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const params = await searchParams
  // ?source= — imagem vinda do Histórico (botão "Editar"). O servidor confere
  // de quem é em /api/edit3/prepare; aqui só repassa.
  const initialSource = typeof params.source === 'string' && params.source.startsWith('https://') ? params.source : null

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const admin = createAdminClient()
  if (!(await canUseEdit3(admin, { id: user.id, email: user.email }))) notFound()

  const balance = await getPayerBalance(admin, user.id)
  return <Edit3Client initialCredits={balance.totalBalance} initialSource={initialSource} />
}
