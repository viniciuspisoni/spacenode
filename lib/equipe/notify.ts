// Equipe 3.0 · avisos de revisão por email. SERVER-ONLY.

import type { SupabaseClient } from '@supabase/supabase-js'
import { sendReviewEmail } from '@/lib/email/send-review-email'
import { listMembers } from './server'

/** Avisa dono e admins (menos quem enviou) que chegou imagem para revisar. */
export async function notifyReviewRequested(
  admin: SupabaseClient,
  ws: { workspaceId: string; name: string },
  authorId: string,
  note: string | null,
  origin: string,
): Promise<void> {
  const members = await listMembers(admin, ws.workspaceId)
  const author = members.find(m => m.userId === authorId)
  await sendReviewEmail({
    kind: 'requested',
    to: members.filter(m => m.role !== 'member' && m.userId !== authorId).map(m => m.email),
    authorName: author?.name ?? 'Alguém da equipe',
    workspaceName: ws.name,
    note,
    url: `${origin}/app/equipe#revisar`,
  })
}

/** Avisa quem fez a imagem que a revisão voltou. */
export async function notifyReviewDecided(
  admin: SupabaseClient,
  ws: { workspaceId: string; name: string },
  authorId: string,
  reviewerId: string,
  approved: boolean,
  note: string | null,
  origin: string,
): Promise<void> {
  if (authorId === reviewerId) return
  const members = await listMembers(admin, ws.workspaceId)
  const author = members.find(m => m.userId === authorId)
  const reviewer = members.find(m => m.userId === reviewerId)
  if (!author?.email) return
  await sendReviewEmail({
    kind: 'decided',
    to: [author.email],
    reviewerName: reviewer?.name ?? 'A equipe',
    workspaceName: ws.name,
    approved,
    note,
    url: `${origin}/app/equipe#revisoes`,
  })
}
