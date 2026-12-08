// Quem vê a ficha beta: quem o dono ativou em /admin/beta (beta_testers sem
// revoked_at) e a equipe interna (para conferir a ficha antes de chamar alguém).
// Server-only: recebe o admin client (service role).
//
// Leitura resiliente: se a tabela ainda não existir (migration não aplicada) ou a
// consulta falhar, ninguém de fora vê a ficha. Nunca quebra a página que chama.

import type { SupabaseClient } from '@supabase/supabase-js'
import { isInternalStaff } from '@/lib/auth/privileged'

export type BetaFeedbackAccess = {
  /** Pode abrir /app/feedback e enviar. */
  allowed: boolean
  /** Ativado pelo dono (grupo beta de verdade). */
  tester: boolean
  /** Equipe SpaceNode: vê a ficha, e o envio entra como interno. */
  staff: boolean
  /** Data do último envio desta pessoa, ou null. */
  lastSubmittedAt: string | null
}

export const NO_BETA_ACCESS: BetaFeedbackAccess = { allowed: false, tester: false, staff: false, lastSubmittedAt: null }

export async function isActiveBetaTester(admin: SupabaseClient, userId: string): Promise<boolean> {
  try {
    const { data, error } = await admin
      .from('beta_testers')
      .select('user_id')
      .eq('user_id', userId)
      .is('revoked_at', null)
      .maybeSingle()
    return !error && !!data
  } catch {
    return false
  }
}

async function lastSubmission(admin: SupabaseClient, userId: string): Promise<string | null> {
  try {
    const { data, error } = await admin
      .from('beta_feedback')
      .select('created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    return error || !data ? null : (data as { created_at: string }).created_at
  } catch {
    return null
  }
}

/** Só o sim/não, para a sidebar: sem ler a data do último envio. */
export async function canSeeBetaFeedback(
  admin: SupabaseClient,
  user: { id: string; email?: string | null },
): Promise<boolean> {
  if (await isActiveBetaTester(admin, user.id)) return true
  return isInternalStaff(admin, user).catch(() => false)
}

export async function getBetaFeedbackAccess(
  admin: SupabaseClient,
  user: { id: string; email?: string | null },
): Promise<BetaFeedbackAccess> {
  const [tester, staff] = await Promise.all([
    isActiveBetaTester(admin, user.id),
    isInternalStaff(admin, user).catch(() => false),
  ])
  if (!tester && !staff) return NO_BETA_ACCESS
  return { allowed: true, tester, staff, lastSubmittedAt: await lastSubmission(admin, user.id) }
}
