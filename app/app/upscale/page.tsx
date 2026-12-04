import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { canUseUpscale3 } from '@/lib/upscale3/access'
import UpscaleClient from './UpscaleClient'

export default async function UpscalePage({
  searchParams,
}: {
  searchParams: Promise<{ source?: string; classico?: string }>
}) {
  const sp = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const admin = createAdminClient()
  // Ampliar 3.0 ligado para esta conta: o menu e o botão "Ampliar" do
  // Histórico caem nele (com a imagem junto). ?classico=1 fica no clássico.
  const upscale3 = await canUseUpscale3(admin, { id: user.id, email: user.email })
  if (upscale3 && sp.classico !== '1') {
    redirect(sp.source ? `/app/ampliar-3?source=${encodeURIComponent(sp.source)}` : '/app/ampliar-3')
  }

  // Saldo da bolsa (dono do workspace) — é dele que a geração debita.
  const balance = await getPayerBalance(admin, user.id)

  return <UpscaleClient initialCredits={balance.planBalance} sourceUrl={sp.source} upscale3Enabled={upscale3} />
}
