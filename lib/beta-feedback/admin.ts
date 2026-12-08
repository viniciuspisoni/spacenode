// Leitura do painel /admin/beta: o grupo, as fichas e os nomes. Server-only
// (admin client). Usado pela página e pelo CSV.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { CsvPerson, FeedbackRow } from './summary'

export type BetaTester = {
  userId: string
  name: string | null
  email: string | null
  plan: string | null
  note: string | null
  invitedAt: string
  revokedAt: string | null
  responses: number
  lastResponseAt: string | null
}

export type BetaAdminData = {
  /** false quando as tabelas ainda não existem (migration não aplicada). */
  ready: boolean
  testers: BetaTester[]
  rows: FeedbackRow[]
  people: Record<string, CsvPerson>
}

const MAX_ROWS = 2000

export async function loadBetaAdmin(admin: SupabaseClient): Promise<BetaAdminData> {
  const [testersRes, rowsRes] = await Promise.all([
    admin.from('beta_testers').select('user_id, note, invited_at, revoked_at').order('invited_at', { ascending: false }),
    admin.from('beta_feedback')
      .select('id, user_id, form_version, answers, context, internal, created_at')
      .order('created_at', { ascending: false })
      .limit(MAX_ROWS),
  ])
  if (testersRes.error || rowsRes.error) {
    console.error('[admin beta] leitura falhou', testersRes.error ?? rowsRes.error)
    return { ready: false, testers: [], rows: [], people: {} }
  }

  const testerRows = (testersRes.data ?? []) as { user_id: string; note: string | null; invited_at: string; revoked_at: string | null }[]
  const rows = (rowsRes.data ?? []) as FeedbackRow[]

  const ids = [...new Set([...testerRows.map(t => t.user_id), ...rows.map(r => r.user_id)])]
  const profiles = new Map<string, { full_name: string | null; email: string | null; plan: string | null }>()
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await admin.from('profiles').select('id, full_name, email, plan').in('id', ids.slice(i, i + 200))
    for (const p of (data ?? []) as { id: string; full_name: string | null; email: string | null; plan: string | null }[]) {
      profiles.set(p.id, p)
    }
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
      invitedAt: t.invited_at,
      revokedAt: t.revoked_at,
      responses: mine.length,
      lastResponseAt: mine[0]?.created_at ?? null,
    }
  })

  return { ready: true, testers, rows, people }
}
