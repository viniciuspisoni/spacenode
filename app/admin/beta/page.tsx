import { notFound } from 'next/navigation'
import { getMarketingStaffContext } from '@/lib/marketing/auth'
import { loadBetaAdmin } from '@/lib/beta-feedback/admin'
import BetaAdminView from './BetaAdminView'

export const metadata = { title: 'Grupo beta · SpaceNode', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

// Grupo beta: quem vê a ficha /app/feedback e o que respondeu. Só staff (404 para os outros).
export default async function BetaAdminPage() {
  const ctx = await getMarketingStaffContext()
  if (!ctx) notFound()
  return <BetaAdminView data={await loadBetaAdmin(ctx.admin)} />
}
