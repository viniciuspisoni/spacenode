// Leitura do painel /admin/beta: quem está ativo (pessoas e equipes), as fichas
// e os nomes. Server-only (admin client). Usado pela página e pelo CSV.

import type { SupabaseClient } from '@supabase/supabase-js'
import { DEFAULT_CADENCE_DAYS } from './access'
import type { CsvPerson, FeedbackRow } from './summary'

export type BetaTester = {
  userId: string
  name: string | null
  email: string | null
  plan: string | null
  note: string | null
  cadenceDays: number
  invitedAt: string
  revokedAt: string | null
  geral: number
  checkins: number
  lastResponseAt: string | null
}

export type BetaTeamRow = {
  workspaceId: string
  name: string
  ownerName: string | null
  ownerEmail: string | null
  /** Membros ativos hoje (quem entrar depois também vê as fichas). */
  members: number
  note: string | null
  cadenceDays: number
  invitedAt: string
  revokedAt: string | null
  checkins: number
  /** Membros diferentes que já fizeram check-in. */
  respondents: number
  lastCheckinAt: string | null
}

export type BetaAdminData = {
  /** false quando as tabelas ainda não existem (migration não aplicada). */
  ready: boolean
  testers: BetaTester[]
  teams: BetaTeamRow[]
  rows: FeedbackRow[]
  people: Record<string, CsvPerson>
  /** Nome de cada workspace citado nas fichas (para o CSV). */
  teamNames: Record<string, string>
}

const MAX_ROWS = 2000
const EMPTY: BetaAdminData = { ready: false, testers: [], teams: [], rows: [], people: {}, teamNames: {} }

type TesterDb = { user_id: string; note: string | null; cadence_days: number | null; invited_at: string; revoked_at: string | null }
type TeamDb = {
  workspace_id: string
  note: string | null
  cadence_days: number | null
  invited_at: string
  revoked_at: string | null
  workspaces: { name: string; owner_id: string } | { name: string; owner_id: string }[] | null
}
type ProfileDb = { id: string; full_name: string | null; email: string | null; plan: string | null }

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v)

async function inChunks<T>(ids: string[], read: (chunk: string[]) => PromiseLike<{ data: unknown }>): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await read(ids.slice(i, i + 200))
    out.push(...((data ?? []) as T[]))
  }
  return out
}

export async function loadBetaAdmin(admin: SupabaseClient): Promise<BetaAdminData> {
  const [testersRes, teamsRes, rowsRes] = await Promise.all([
    admin.from('beta_testers').select('user_id, note, cadence_days, invited_at, revoked_at').order('invited_at', { ascending: false }),
    admin.from('beta_teams').select('workspace_id, note, cadence_days, invited_at, revoked_at, workspaces(name, owner_id)').order('invited_at', { ascending: false }),
    admin.from('beta_feedback')
      .select('id, user_id, form, form_version, answers, context, internal, workspace_id, folder_id, created_at')
      .order('created_at', { ascending: false })
      .limit(MAX_ROWS),
  ])
  if (testersRes.error || teamsRes.error || rowsRes.error) {
    console.error('[admin beta] leitura falhou', testersRes.error ?? teamsRes.error ?? rowsRes.error)
    return EMPTY
  }

  const testerRows = (testersRes.data ?? []) as TesterDb[]
  const teamRows = (teamsRes.data ?? []) as TeamDb[]
  const rows = (rowsRes.data ?? []) as FeedbackRow[]

  // Membros ativos de cada equipe ativada (contagem) e nomes dos workspaces das fichas.
  const teamIds = teamRows.map(t => t.workspace_id)
  const memberRows = await inChunks<{ workspace_id: string }>(teamIds, chunk =>
    admin.from('workspace_members').select('workspace_id').in('workspace_id', chunk).eq('status', 'active'))
  const memberCount = new Map<string, number>()
  for (const m of memberRows) memberCount.set(m.workspace_id, (memberCount.get(m.workspace_id) ?? 0) + 1)

  const teamNames: Record<string, string> = {}
  for (const t of teamRows) teamNames[t.workspace_id] = one(t.workspaces)?.name ?? 'Equipe'
  const missing = [...new Set(rows.map(r => r.workspace_id).filter((id): id is string => !!id && !(id in teamNames)))]
  const extra = await inChunks<{ id: string; name: string }>(missing, chunk => admin.from('workspaces').select('id, name').in('id', chunk))
  for (const w of extra) teamNames[w.id] = w.name

  const owners = teamRows.map(t => one(t.workspaces)?.owner_id).filter((id): id is string => !!id)
  const ids = [...new Set([...testerRows.map(t => t.user_id), ...rows.map(r => r.user_id), ...owners])]
  const profiles = new Map<string, ProfileDb>()
  for (const p of await inChunks<ProfileDb>(ids, chunk => admin.from('profiles').select('id, full_name, email, plan').in('id', chunk))) {
    profiles.set(p.id, p)
  }

  const people: Record<string, CsvPerson> = {}
  for (const id of ids) {
    const p = profiles.get(id)
    people[id] = { name: p?.full_name ?? null, email: p?.email ?? null }
  }

  const testers: BetaTester[] = testerRows.map(t => {
    const mine = rows.filter(r => r.user_id === t.user_id)
    return {
      userId: t.user_id,
      name: people[t.user_id]?.name ?? null,
      email: people[t.user_id]?.email ?? null,
      plan: profiles.get(t.user_id)?.plan ?? null,
      note: t.note,
      cadenceDays: Number(t.cadence_days) || DEFAULT_CADENCE_DAYS,
      invitedAt: t.invited_at,
      revokedAt: t.revoked_at,
      geral: mine.filter(r => r.form === 'geral').length,
      checkins: mine.filter(r => r.form === 'projeto').length,
      lastResponseAt: mine[0]?.created_at ?? null,
    }
  })

  const teams: BetaTeamRow[] = teamRows.map(t => {
    const ws = one(t.workspaces)
    const checkins = rows.filter(r => r.form === 'projeto' && r.workspace_id === t.workspace_id && !r.internal)
    return {
      workspaceId: t.workspace_id,
      name: ws?.name ?? 'Equipe',
      ownerName: ws ? people[ws.owner_id]?.name ?? null : null,
      ownerEmail: ws ? people[ws.owner_id]?.email ?? null : null,
      members: memberCount.get(t.workspace_id) ?? 0,
      note: t.note,
      cadenceDays: Number(t.cadence_days) || DEFAULT_CADENCE_DAYS,
      invitedAt: t.invited_at,
      revokedAt: t.revoked_at,
      checkins: checkins.length,
      respondents: new Set(checkins.map(r => r.user_id)).size,
      lastCheckinAt: checkins[0]?.created_at ?? null,
    }
  })

  return { ready: true, testers, teams, rows, people, teamNames }
}
