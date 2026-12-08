import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getActiveWorkspace } from '@/lib/workspaces/context'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { editV4Enabled, editV4ChargeEnabled, editV4Route } from '@/lib/edit-v4/flags'
import { nodesForEdit } from '@/lib/edit-v4/pricing'
import { tierFor } from './model'

export function revisionTier(plan: string) {
  if (!editV4Enabled()) return null
  return tierFor(plan, process.env.NODI_REVISOES_PRO === '1', process.env.NODI_REVISOES_STUDIO === '1')
}
export class RevisionError extends Error {
  constructor(public status: number, message: string) { super(message) }
}
export async function revisionAccess() {
  if (!revisionTier('studio')) throw new RevisionError(404, 'Recurso indisponível.')
  const session = await createClient()
  const { data: { user } } = await session.auth.getUser()
  if (!user) throw new RevisionError(401, 'Entre na sua conta.')
  const db = createAdminClient()
  const [workspace, balance] = await Promise.all([getActiveWorkspace(db, user.id), getPayerBalance(db, user.id)])
  const tier = revisionTier(balance.planId)
  if (!tier || !workspace || balance.payerId !== workspace.ownerId) throw new RevisionError(403, 'Recurso indisponível para este plano.')
  const price = editV4ChargeEnabled() ? nodesForEdit({ provider: editV4Route() }) : 0
  return { db, session, userId: user.id, workspace, balance, studio: tier === 'studio', price }
}
