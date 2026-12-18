import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { assertSafeImageUrl } from '@/lib/edit-v3/ssrf'
import { animar35FlagOn, canUseAnimar3 } from '@/lib/animar3/access'
import { ANIMAR3_DEFAULT_ENGINE, animar3EngineViews } from '@/lib/animar3/engines'
import Animar3Client from './Animar3Client'

// Animar 3.0 — aberto a todo usuário logado enquanto ANIMAR3_ENABLED=1
// (lib/animar3/access). Com a chave desligada, a página não existe.
export default async function Animar3Page({
  searchParams,
}: {
  searchParams: Promise<{ source?: string }>
}) {
  const sp = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const admin = createAdminClient()
  if (!(await canUseAnimar3(admin, { id: user.id, email: user.email }))) notFound()

  // Saldo da bolsa (dono do workspace): é dele que a geração debita.
  const balance = await getPayerBalance(admin, user.id)

  let source: string | null = null
  if (sp.source) {
    try { assertSafeImageUrl(sp.source); source = sp.source } catch { /* deep link inválido: ignora */ }
  }

  // Só nome, resolução, espera e nodes: endpoint e custo em US$ ficam no servidor.
  return (
    <Animar3Client
      initialCredits={balance.totalBalance}
      engines={animar3EngineViews(animar35FlagOn())}
      defaultEngine={ANIMAR3_DEFAULT_ENGINE}
      sourceUrl={source}
    />
  )
}
