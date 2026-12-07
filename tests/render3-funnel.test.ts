// Renderizar 3.0 no funil de ativação: a rota grava generation_completed por
// opção entregue e first_generation na primeira imagem da conta, depois da
// resposta (after), como o Renderizar clássico. Falha total não grava nada.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const m = vi.hoisted(() => ({
  previous: false,
  fail: false,
  inserted: 0,
  callbacks: [] as Array<() => Promise<void>>,
  track: vi.fn<(admin: unknown, input: unknown) => Promise<void>>(async () => {}),
}))

vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (cb: () => Promise<void>) => { m.callbacks.push(cb) },
}))
vi.mock('@/lib/analytics/server', () => ({ trackServerEvent: m.track }))
vi.mock('@/lib/auth/request-user', () => ({ getRequestUser: async () => ({ user: { id: 'u1', email: 'a@b.c' } }) }))
vi.mock('@/lib/render3/access', () => ({ canUseRender3: async () => true }))
vi.mock('@/lib/storage/fetch', () => ({ assertSafeFetchUrl: () => {}, fetchStorageBuffer: async () => Buffer.from('img') }))
vi.mock('@/lib/render3/exposure', () => ({ matchExposure: async () => ({ png: Buffer.from('png'), gamma: 1, before: 0.4, after: 0.4 }) }))
vi.mock('@/lib/billing/refund-nodes', () => ({ refundNodes: vi.fn(async () => {}) }))
vi.mock('@/lib/workspaces/context', () => ({ getPayerId: async () => 'u1' }))
vi.mock('@/lib/equipe/server', () => ({ teamMaterialUrls: async () => new Set<string>() }))
vi.mock('@/lib/ai/image-provider', () => ({
  generateImage: async () => {
    if (m.fail) throw new Error('fal fora do ar')
    return { images: [{ url: 'https://fal.example/out.png' }], requestId: 'req', provider: 'fal', providerModel: 'x', fallbackUsed: false }
  },
  uploadToStorage: async () => 'https://cdn.example/space-mestres/u1/renders/out.png',
}))

function builder(table: string) {
  const b: Record<string, unknown> = {}
  for (const k of ['select', 'eq', 'in', 'limit', 'insert']) b[k] = () => b
  b.maybeSingle = async () => ({ data: m.previous ? { id: 'old' } : null, error: null })
  b.single = async () => table === 'renders'
    ? { data: { id: `r${++m.inserted}` }, error: null }
    : { data: { total_balance: 90 }, error: null }
  return b
}
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: builder, rpc: async () => ({ error: null }) }),
}))

const { POST } = await import('@/app/api/render3/route')

function request() {
  return new NextRequest('https://spacenode.test/api/render3', {
    method: 'POST',
    body: JSON.stringify({ engine: 'rigel', light: 'original', inputUrl: 'https://cdn.example/space-mestres/u1/render3-source/a.png' }),
  })
}

async function flush() {
  for (const cb of m.callbacks.splice(0)) await cb()
}

beforeEach(() => {
  m.previous = false; m.fail = false; m.inserted = 0; m.callbacks.length = 0; m.track.mockClear()
  process.env.FAL_KEY = 'test'
  vi.stubGlobal('fetch', vi.fn(async () => new Response(Buffer.from('png'))))
})

describe('Renderizar 3.0 no funil de ativação', () => {
  it('primeira imagem da conta: generation_completed e first_generation', async () => {
    const res = await POST(request())
    expect(res.status).toBe(200)
    expect(m.track).not.toHaveBeenCalled() // só depois da resposta
    await flush()
    const events = m.track.mock.calls.map(c => c[1] as { event: string; dedupeKey: string; props?: Record<string, unknown> })
    expect(events.map(e => e.event)).toEqual(['generation_completed', 'first_generation'])
    expect(events[0].dedupeKey).toBe('render:r1')
    expect(events[0].props).toMatchObject({ engine: 'rigel', first_render: true, version: '3.0' })
    expect(events[1].dedupeKey).toBe('first-render:u1')
  })

  it('conta que já renderizou: só generation_completed', async () => {
    m.previous = true
    await POST(request())
    await flush()
    const events = m.track.mock.calls.map(c => c[1] as { event: string; props?: Record<string, unknown> })
    expect(events.map(e => e.event)).toEqual(['generation_completed'])
    expect(events[0].props).toMatchObject({ first_render: false })
  })

  it('geração que falhou inteira não conta como ativação', async () => {
    m.fail = true
    const res = await POST(request())
    expect(res.status).toBe(502)
    await flush()
    expect(m.track).not.toHaveBeenCalled()
  })
})
