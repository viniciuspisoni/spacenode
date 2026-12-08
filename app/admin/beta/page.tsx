import { notFound } from 'next/navigation'
import { getMarketingStaffContext } from '@/lib/marketing/auth'
import { loadBetaAdmin } from '@/lib/beta-feedback/admin'
import { isFormId } from '@/lib/beta-feedback/forms'
import BetaAdminView from './BetaAdminView'

export const metadata = { title: 'Grupo beta · SpaceNode', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

// Grupo beta: quem vê as fichas em /app/feedback (pessoas e equipes) e o que
// responderam. ?ficha=geral|projeto escolhe a ficha. Só staff (404 para os outros).
export default async function BetaAdminPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const ctx = await getMarketingStaffContext()
  if (!ctx) notFound()
  const { ficha } = await searchParams
  const formId = typeof ficha === 'string' && isFormId(ficha) ? ficha : 'geral'
  return <BetaAdminView data={await loadBetaAdmin(ctx.admin)} formId={formId} />
}
