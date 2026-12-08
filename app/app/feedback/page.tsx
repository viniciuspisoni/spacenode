import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getBetaFeedbackAccess } from '@/lib/beta-feedback/access'
import FeedbackForm from './_components/FeedbackForm'

export const metadata = { title: 'Ficha beta · SpaceNode', robots: { index: false, follow: false } }

// Ficha de feedback do grupo beta. Só para quem o dono ativou em /admin/beta (e a
// equipe interna, para conferir). Para os outros a página não existe.
export default async function FeedbackPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const access = await getBetaFeedbackAccess(createAdminClient(), user)
  if (!access.allowed) notFound()

  return (
    <FeedbackForm
      userId={user.id}
      // Equipe: o envio entra como interno (fora dos números do painel).
      preview={access.staff}
      lastSubmittedAt={access.lastSubmittedAt}
    />
  )
}
