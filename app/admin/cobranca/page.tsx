import { notFound } from 'next/navigation'
import { getMarketingStaffContext } from '@/lib/marketing/auth'
import BillingNoticesClient, { type NoticeRow } from './BillingNoticesClient'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Cobrança · SpaceNode', robots: { index: false, follow: false } }

// Rascunhos da régua de cobrança do mensal do Asaas (Fase 2). O webhook e o
// cron só escrevem rascunhos; daqui o dono envia (com o texto revisado), marca
// como enviado por outro canal ou descarta.
export default async function BillingNoticesPage() {
  const ctx = await getMarketingStaffContext()
  if (!ctx) notFound()

  const cols = 'id, user_id, subscription_id, payment_id, step, recipient, subject, body, status, created_at, decided_at'
  const [drafts, decided] = await Promise.all([
    ctx.admin.from('asaas_billing_notices').select(cols).eq('status', 'draft').order('created_at', { ascending: false }).limit(100),
    ctx.admin.from('asaas_billing_notices').select(cols).neq('status', 'draft').order('decided_at', { ascending: false }).limit(30),
  ])
  const missing = drafts.error?.code === '42P01' || drafts.error?.code === 'PGRST205'

  return (
    <BillingNoticesClient
      drafts={(drafts.data ?? []) as NoticeRow[]}
      decided={(decided.data ?? []) as NoticeRow[]}
      unavailable={missing ? 'A tabela asaas_billing_notices ainda não existe (migration 20261204120000 não aplicada).' : drafts.error ? 'Falha ao ler os rascunhos.' : null}
    />
  )
}
