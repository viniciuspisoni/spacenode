// Quem vê as fichas beta e quando o check-in do projeto vence. Server-only:
// recebe o admin client (service role).
//
// Vê as fichas: quem o dono ativou sozinho (beta_testers), todo membro ativo de
// uma equipe ativada (beta_teams, inclusive quem entrou depois da ativação) e a
// equipe interna (para conferir; o envio dela entra como interno).
//
// Leitura resiliente: se as tabelas ainda não existirem (migration não aplicada)
// ou a consulta falhar, ninguém de fora vê as fichas. Nunca quebra a página.

import type { SupabaseClient } from '@supabase/supabase-js'
import { isInternalStaff } from '@/lib/auth/privileged'
import type { FormId } from './form'

const DAY_MS = 24 * 60 * 60 * 1000
/** Folga do vencimento: quem faz o check-in na segunda à tarde vê o convite na segunda seguinte de manhã. */
const DUE_SLACK_MS = 12 * 60 * 60 * 1000
export const DEFAULT_CADENCE_DAYS = 14
export const CADENCES = [7, 14] as const

export const cadenceLabel = (days: number) => (days === 7 ? 'toda semana' : 'a cada quinze dias')

export type BetaTeam = { id: string; name: string; cadenceDays: number }

export type BetaFeedbackAccess = {
  /** Pode abrir /app/feedback e enviar. */
  allowed: boolean
  /** Ativado (sozinho ou pela equipe): recebe os convites. Staff sozinho só vê. */
  participant: boolean
  tester: boolean
  team: BetaTeam | null
  staff: boolean
  /** Ritmo do check-in: o mais curto entre a ativação da pessoa e a da equipe. */
  cadenceDays: number
  /** Último envio de cada ficha (ISO) ou null. */
  last: Record<FormId, string | null>
  /** O check-in do projeto venceu (nunca feito ou passou o ritmo). */
  checkinDue: boolean
  /** Quando o próximo check-in vence (ISO); null se já venceu. */
  nextCheckinAt: string | null
}

export const NO_BETA_ACCESS: BetaFeedbackAccess = {
  allowed: false, participant: false, tester: false, team: null, staff: false,
  cadenceDays: DEFAULT_CADENCE_DAYS, last: { geral: null, projeto: null }, checkinDue: false, nextCheckinAt: null,
}

/** Ativação da pessoa sozinha: o ritmo dela, ou null se não está ativa. */
async function testerCadence(admin: SupabaseClient, userId: string): Promise<number | null> {
  try {
    const { data, error } = await admin
      .from('beta_testers')
      .select('cadence_days')
      .eq('user_id', userId)
      .is('revoked_at', null)
      .maybeSingle()
    return error || !data ? null : Number((data as { cadence_days: number }).cadence_days) || DEFAULT_CADENCE_DAYS
  } catch {
    return null
  }
}

/** Equipe ativada da pessoa (cada pessoa tem no máximo um workspace ativo). */
export async function activeBetaTeam(admin: SupabaseClient, userId: string): Promise<BetaTeam | null> {
  try {
    const { data: member, error } = await admin
      .from('workspace_members')
      .select('workspace_id')
      .eq('user_id', userId)
      .eq('status', 'active')
      .limit(1)
      .maybeSingle()
    if (error || !member) return null
    const workspaceId = (member as { workspace_id: string }).workspace_id
    const { data: team, error: teamError } = await admin
      .from('beta_teams')
      .select('cadence_days, workspaces(name)')
      .eq('workspace_id', workspaceId)
      .is('revoked_at', null)
      .maybeSingle()
    if (teamError || !team) return null
    const row = team as { cadence_days: number; workspaces: { name: string } | { name: string }[] | null }
    const ws = Array.isArray(row.workspaces) ? row.workspaces[0] : row.workspaces
    return { id: workspaceId, name: ws?.name ?? 'Equipe', cadenceDays: Number(row.cadence_days) || DEFAULT_CADENCE_DAYS }
  } catch {
    return null
  }
}

async function lastByForm(admin: SupabaseClient, userId: string): Promise<Record<FormId, string | null>> {
  const last: Record<FormId, string | null> = { geral: null, projeto: null }
  try {
    const { data, error } = await admin
      .from('beta_feedback')
      .select('form, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(50)
    if (error || !data) return last
    for (const row of data as { form: FormId; created_at: string }[]) {
      if (row.form in last && !last[row.form]) last[row.form] = row.created_at
    }
  } catch { /* sem histórico: tudo pendente */ }
  return last
}

/**
 * O convite do Dashboard, um por vez. Quem o dono ativou sozinho vê primeiro a
 * ficha geral; quem entrou pela equipe vê primeiro o check-in (foi para ele que a
 * equipe foi ativada). Staff sem ativação não recebe convite.
 */
export function betaInvite(access: BetaFeedbackAccess): FormId | null {
  if (!access.participant) return null
  const pending: Record<FormId, boolean> = { geral: !access.last.geral, projeto: access.checkinDue }
  const order: FormId[] = access.tester ? ['geral', 'projeto'] : ['projeto', 'geral']
  return order.find(id => pending[id]) ?? null
}

/** Só o sim/não, para a sidebar: sem ler os envios. */
export async function canSeeBetaFeedback(
  admin: SupabaseClient,
  user: { id: string; email?: string | null },
): Promise<boolean> {
  const [cadence, team] = await Promise.all([testerCadence(admin, user.id), activeBetaTeam(admin, user.id)])
  if (cadence !== null || team) return true
  return isInternalStaff(admin, user).catch(() => false)
}

export async function getBetaFeedbackAccess(
  admin: SupabaseClient,
  user: { id: string; email?: string | null },
  now: Date = new Date(),
): Promise<BetaFeedbackAccess> {
  const [cadence, team, staff] = await Promise.all([
    testerCadence(admin, user.id),
    activeBetaTeam(admin, user.id),
    isInternalStaff(admin, user).catch(() => false),
  ])
  const tester = cadence !== null
  const participant = tester || !!team
  if (!participant && !staff) return NO_BETA_ACCESS

  const cadences = [cadence, team?.cadenceDays].filter((n): n is number => typeof n === 'number')
  const cadenceDays = cadences.length ? Math.min(...cadences) : DEFAULT_CADENCE_DAYS
  const last = await lastByForm(admin, user.id)
  const nextAt = last.projeto ? new Date(new Date(last.projeto).getTime() + cadenceDays * DAY_MS - DUE_SLACK_MS) : null
  const due = !nextAt || nextAt.getTime() <= now.getTime()

  return {
    allowed: true,
    participant,
    tester,
    team,
    staff,
    cadenceDays,
    last,
    checkinDue: participant && due,
    nextCheckinAt: due || !nextAt ? null : nextAt.toISOString(),
  }
}
