import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerBalance } from '@/lib/workspaces/balance'
import AnimateClient from './AnimateClient'
import { assertSafeImageUrl } from '@/lib/edit-v3/ssrf'
import { canUseAnimar3 } from '@/lib/animar3/access'

export default async function VideoPage({ searchParams }: { searchParams: Promise<{ source?: string; classico?: string }> }) {
  const sp = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const admin = createAdminClient()
  // Animar 3.0 ligado para esta conta: o menu e os atalhos para o Animar caem
  // nele (com a imagem junto). ?classico=1 fica nesta tela.
  if (sp.classico !== '1' && (await canUseAnimar3(admin, { id: user.id, email: user.email }))) {
    redirect(sp.source ? `/app/animar-3?source=${encodeURIComponent(sp.source)}` : '/app/animar-3')
  }

  // Saldo da bolsa (dono do workspace) — é dele que a geração debita.
  const balance = await getPayerBalance(admin, user.id)

  let source: string | null = null
  if (sp.source) {
    try { assertSafeImageUrl(sp.source); source = sp.source } catch { /* Ignore invalid deep links. */ }
  }
  return <AnimateClient initialCredits={balance.totalBalance} initialSourceUrl={source} />
}
