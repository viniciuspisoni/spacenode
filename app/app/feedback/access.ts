// Abertura comum das páginas /app/feedback/*: usuário logado e com acesso às
// fichas beta; para os outros a página não existe. Server-only.

import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getBetaFeedbackAccess } from '@/lib/beta-feedback/access'

export const longDate = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', timeZone: 'America/Sao_Paulo' }).format(new Date(iso))

export async function requireBetaAccess() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const admin = createAdminClient()
  const access = await getBetaFeedbackAccess(admin, user)
  if (!access.allowed) notFound()
  return { user, admin, access }
}
