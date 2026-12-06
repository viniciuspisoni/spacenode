// Público do copiloto (equipe → pagantes → todos), teto por nível e a
// telemetria que sustenta o limite diário do autopiloto.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const mock = vi.hoisted(() => ({
  staff: vi.fn(),
  paying: vi.fn(),
  rateLimit: vi.fn(),
}))
vi.mock('@/lib/auth/privileged', () => ({ isInternalStaff: mock.staff }))
vi.mock('@/lib/billing/paying', () => ({ isPayingAccount: mock.paying }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: mock.rateLimit }))

import { isNodiV2EnabledFor, nodiV2Audience, resolveNodiV2Access } from '@/lib/nodi/v2/flags'
import { V2_FREE_LIMITS, V2_LIMITS, checkUserBudget } from '@/lib/nodi/v2/budget'
import { sanitizeClientEventMeta, sanitizeEventMeta } from '@/lib/nodi/telemetry'
import { getAutoSpentToday } from '@/lib/nodi/v4/settings'

const admin = {} as SupabaseClient
const user = { id: 'u1', email: 'cliente@exemplo.com' }

function setup(env: Record<string, string>, who: { staff?: boolean; paying?: boolean } = {}) {
  vi.stubEnv('NODI_V2_ENABLED', '1')
  vi.stubEnv('NODI_V2_AUDIENCE', '')
  vi.stubEnv('NODI_INTERNAL_USERS_ONLY', '')
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v)
  mock.staff.mockResolvedValue(who.staff ?? false)
  mock.paying.mockResolvedValue(who.paying ?? false)
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

describe('público do copiloto', () => {
  it('flag geral desligada fecha para todos, até a equipe', async () => {
    setup({ NODI_V2_ENABLED: '0', NODI_V2_AUDIENCE: 'todos' }, { staff: true, paying: true })
    expect(await resolveNodiV2Access(admin, user)).toEqual({ allowed: false, level: null })
  })

  it('padrão = só a equipe', async () => {
    setup({}, { paying: true })
    expect(nodiV2Audience()).toBe('equipe')
    expect(await resolveNodiV2Access(admin, user)).toEqual({ allowed: false, level: null })
    expect(mock.paying).not.toHaveBeenCalled()
    mock.staff.mockResolvedValue(true)
    expect(await resolveNodiV2Access(admin, user)).toEqual({ allowed: true, level: 'staff' })
  })

  it('pagantes: assinatura abre, grátis continua fora', async () => {
    setup({ NODI_V2_AUDIENCE: 'pagantes' }, { paying: true })
    expect(await resolveNodiV2Access(admin, user)).toEqual({ allowed: true, level: 'paid' })
    mock.paying.mockResolvedValue(false)
    expect(await resolveNodiV2Access(admin, user)).toEqual({ allowed: false, level: null })
    expect(await isNodiV2EnabledFor(admin, user)).toBe(false)
  })

  it('todos: grátis entra no nível free', async () => {
    setup({ NODI_V2_AUDIENCE: 'todos' })
    expect(await resolveNodiV2Access(admin, user)).toEqual({ allowed: true, level: 'free' })
  })

  it('legado NODI_INTERNAL_USERS_ONLY=0 continua abrindo para todos; valor estranho cai no legado', async () => {
    setup({ NODI_INTERNAL_USERS_ONLY: '0' })
    expect(nodiV2Audience()).toBe('todos')
    setup({ NODI_V2_AUDIENCE: 'clientes' })
    expect(nodiV2Audience()).toBe('equipe')
  })
})

describe('teto por nível', () => {
  it('grátis usa o teto baixo; pago e equipe, o normal', async () => {
    mock.rateLimit.mockResolvedValue({ allowed: true })
    await checkUserBudget(admin, 'u1', 'free')
    expect(mock.rateLimit).toHaveBeenCalledWith(admin, 'nodi-v2-day:u1', V2_FREE_LIMITS.perDay, 86_400)
    expect(mock.rateLimit).toHaveBeenCalledWith(admin, 'nodi-v2-mon:u1', V2_FREE_LIMITS.perMonth, 2_592_000)
    mock.rateLimit.mockClear()
    await checkUserBudget(admin, 'u1', 'paid')
    expect(mock.rateLimit).toHaveBeenCalledWith(admin, 'nodi-v2-day:u1', V2_LIMITS.perDay, 86_400)
  })

  it('grátis estourado recebe aviso de que volta amanhã', async () => {
    mock.rateLimit.mockImplementation(async (_a: unknown, key: string) => ({ allowed: !key.startsWith('nodi-v2-day') }))
    const result = await checkUserBudget(admin, 'u1', 'free')
    expect(result.allowed).toBe(false)
    expect(result.reason).toContain(`${V2_FREE_LIMITS.perDay} mensagens de hoje`)
  })
})

describe('telemetria do autopiloto', () => {
  it('auto e access sobrevivem no servidor e não podem vir do painel', () => {
    const meta = { kind: 'render3', cost: 20, auto: true, count: 2, access: 'paid' }
    expect(sanitizeEventMeta(meta)).toEqual(meta)
    expect(sanitizeClientEventMeta(meta)).toEqual({ kind: 'render3', cost: 20, count: 2 })
  })

  it('o limite diário soma o que o autopiloto gravou (antes somava sempre 0)', async () => {
    const rows = [
      { meta: sanitizeEventMeta({ kind: 'render3', cost: 20, auto: true, count: 2 }) },
      { meta: sanitizeEventMeta({ kind: 'upscale3', cost: 10, auto: true, count: 1 }) },
      { meta: sanitizeEventMeta({ kind: 'render', cost: 40, auto: false, count: 1 }) },
    ]
    const query = { select: () => query, eq: () => query, gte: () => query, limit: async () => ({ data: rows }) }
    const db = { from: () => query } as unknown as SupabaseClient
    expect(await getAutoSpentToday(db, 'u1')).toBe(30)
  })
})
