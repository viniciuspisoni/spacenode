import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

// Banco falso: cada tabela devolve um resultado fixo, qualquer que seja o filtro,
// e anota o que foi escrito (upsert/update).
type Result = { data: unknown; error: unknown }
const writes: { table: string; op: string; row: unknown }[] = []
function fakeAdmin(tables: Record<string, Partial<Result>>) {
  return {
    from(table: string) {
      const res: Result = { data: null, error: null, ...tables[table] }
      const b: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'is', 'in', 'ilike', 'order', 'limit', 'not', 'gte']) b[m] = () => b
      b.maybeSingle = () => Promise.resolve(res)
      b.single = () => Promise.resolve(res)
      b.then = (ok: (r: Result) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(res).then(ok, ko)
      b.upsert = (row: unknown) => { writes.push({ table, op: 'upsert', row }); return Promise.resolve({ error: null }) }
      b.update = (row: unknown) => { writes.push({ table, op: 'update', row }); return b }
      return b
    },
  }
}

const mocks = vi.hoisted(() => ({ staff: vi.fn(), workspace: vi.fn(), gate: vi.fn() }))
vi.mock('@/lib/auth/privileged', () => ({ isInternalStaff: mocks.staff }))
vi.mock('@/lib/workspaces/context', () => ({ getActiveWorkspace: mocks.workspace }))
vi.mock('@/lib/marketing/api', () => ({ staffOr404: mocks.gate }))

import { betaInvite, getBetaFeedbackAccess, NO_BETA_ACCESS } from '@/lib/beta-feedback/access'
import { POST as teamsPOST, PATCH as teamsPATCH } from '@/app/api/admin/beta/teams/route'
import { PATCH as testersPATCH } from '@/app/api/admin/beta/testers/route'

const DAY = 24 * 60 * 60 * 1000
const NOW = new Date('2026-12-08T15:00:00.000Z')
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString()
const user = { id: 'u1', email: 'ana@example.com' }

const team = (cadence = 7) => ({
  workspace_members: { data: { workspace_id: 'w1' } },
  beta_teams: { data: { cadence_days: cadence, workspaces: { name: 'Estúdio Norte' } } },
})

describe('quem vê as fichas e quando o check-in vence', () => {
  beforeEach(() => { mocks.staff.mockResolvedValue(false) })

  it('fora do grupo e fora da equipe SpaceNode: nada', async () => {
    const access = await getBetaFeedbackAccess(fakeAdmin({}) as never, user, NOW)
    expect(access).toEqual(NO_BETA_ACCESS)
    expect(betaInvite(access)).toBeNull()
  })

  it('membro de equipe ativada vê as fichas, com o ritmo da equipe, e o convite do check-in vem primeiro', async () => {
    const access = await getBetaFeedbackAccess(fakeAdmin({ ...team(7), beta_feedback: { data: [{ form: 'projeto', created_at: ago(8) }] } }) as never, user, NOW)
    expect(access).toMatchObject({ allowed: true, participant: true, tester: false, team: { id: 'w1', name: 'Estúdio Norte', cadenceDays: 7 }, cadenceDays: 7, checkinDue: true, nextCheckinAt: null })
    expect(access.last).toEqual({ geral: null, projeto: ago(8) })
    expect(betaInvite(access)).toBe('projeto')
  })

  it('ativada sozinha e pela equipe: vale o ritmo mais curto; check-in em dia não convida, a geral sim', async () => {
    const access = await getBetaFeedbackAccess(fakeAdmin({
      ...team(7),
      beta_testers: { data: { cadence_days: 14 } },
      beta_feedback: { data: [{ form: 'projeto', created_at: ago(3) }, { form: 'projeto', created_at: ago(10) }] },
    }) as never, user, NOW)
    expect(access.cadenceDays).toBe(7)
    expect(access.checkinDue).toBe(false)
    // Vence 7 dias depois do último, com 12 horas de folga.
    expect(access.nextCheckinAt).toBe(new Date(NOW.getTime() - 3 * DAY + 7 * DAY - 12 * 60 * 60 * 1000).toISOString())
    expect(betaInvite(access)).toBe('geral')
  })

  it('a folga de 12 horas: 6 dias e meio depois já vence', async () => {
    const access = await getBetaFeedbackAccess(fakeAdmin({ ...team(7), beta_feedback: { data: [{ form: 'projeto', created_at: ago(6.5) }] } }) as never, user, NOW)
    expect(access.checkinDue).toBe(true)
  })

  it('pessoa ativada sozinha vê a geral primeiro; depois de responder, o check-in', async () => {
    const solo = { beta_testers: { data: { cadence_days: 14 } } }
    const fresh = await getBetaFeedbackAccess(fakeAdmin(solo) as never, user, NOW)
    expect(fresh).toMatchObject({ tester: true, team: null, cadenceDays: 14, checkinDue: true })
    expect(betaInvite(fresh)).toBe('geral')
    const answered = await getBetaFeedbackAccess(fakeAdmin({ ...solo, beta_feedback: { data: [{ form: 'geral', created_at: ago(1) }] } }) as never, user, NOW)
    expect(betaInvite(answered)).toBe('projeto')
  })

  it('equipe SpaceNode sem ativação vê as fichas, mas sem convite nem ritmo', async () => {
    mocks.staff.mockResolvedValue(true)
    const access = await getBetaFeedbackAccess(fakeAdmin({}) as never, user, NOW)
    expect(access).toMatchObject({ allowed: true, participant: false, staff: true, checkinDue: false })
    expect(betaInvite(access)).toBeNull()
  })

  it('tabelas ausentes (migration não aplicada): ninguém de fora vê', async () => {
    const broken = { error: { message: 'relation does not exist' } }
    const access = await getBetaFeedbackAccess(fakeAdmin({ beta_testers: broken, workspace_members: { data: { workspace_id: 'w1' } }, beta_teams: broken }) as never, user, NOW)
    expect(access.allowed).toBe(false)
  })
})

// ── Rotas do painel ─────────────────────────────────────────────────────────
const ORIGIN = 'https://spacenode.app'
const req = (method: string, path: string, body: unknown) =>
  new NextRequest(`${ORIGIN}${path}`, { method, headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) })

describe('/api/admin/beta/teams e /testers', () => {
  let admin: ReturnType<typeof fakeAdmin>
  beforeEach(() => {
    vi.clearAllMocks()
    writes.length = 0
    admin = fakeAdmin({
      profiles: { data: { id: 'p1', email: 'socia@estudio.com', full_name: 'Sócia' } },
      beta_teams: { data: [{ workspace_id: 'w1' }] },
      beta_testers: { data: [{ user_id: 'p1' }] },
    })
    mocks.gate.mockResolvedValue({ ok: true, ctx: { admin, user: { id: 'staff' } } })
  })

  it('ativa o escritório de quem tem o e-mail, com o ritmo escolhido', async () => {
    mocks.workspace.mockResolvedValue({ workspaceId: 'w1', name: 'Estúdio Norte', type: 'office', role: 'member', ownerId: 'o1' })
    const res = await teamsPOST(req('POST', '/api/admin/beta/teams', { email: 'Socia@Estudio.com', cadenceDays: 7, note: ' 4 arquitetos ' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ workspaceId: 'w1', name: 'Estúdio Norte' })
    expect(writes).toEqual([{ table: 'beta_teams', op: 'upsert', row: expect.objectContaining({ workspace_id: 'w1', cadence_days: 7, note: '4 arquitetos', invited_by: 'staff', revoked_at: null }) }])
  })

  it('conta sozinha não vira equipe; ritmo fora de 7 ou 14 é recusado', async () => {
    mocks.workspace.mockResolvedValue({ workspaceId: 'w2', name: 'Pessoal', type: 'individual', role: 'owner', ownerId: 'p1' })
    expect((await teamsPOST(req('POST', '/api/admin/beta/teams', { email: 'socia@estudio.com' }))).status).toBe(400)
    expect((await teamsPOST(req('POST', '/api/admin/beta/teams', { email: 'socia@estudio.com', cadenceDays: 10 }))).status).toBe(400)
    expect(writes).toEqual([])
  })

  it('muda só o ritmo, sem desativar', async () => {
    expect((await teamsPATCH(req('PATCH', '/api/admin/beta/teams', { workspaceId: '3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c', cadenceDays: 14 }))).status).toBe(200)
    expect((await testersPATCH(req('PATCH', '/api/admin/beta/testers', { userId: '3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c', cadenceDays: 7 }))).status).toBe(200)
    expect(writes).toEqual([
      { table: 'beta_teams', op: 'update', row: { cadence_days: 14 } },
      { table: 'beta_testers', op: 'update', row: { cadence_days: 7 } },
    ])
    expect((await testersPATCH(req('PATCH', '/api/admin/beta/testers', { userId: '3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c' }))).status).toBe(400)
  })

  it('quem não é da equipe SpaceNode recebe 404', async () => {
    mocks.gate.mockResolvedValue({ ok: false, res: new Response(null, { status: 404 }) })
    expect((await teamsPOST(req('POST', '/api/admin/beta/teams', { email: 'x@y.com' }))).status).toBe(404)
  })
})
