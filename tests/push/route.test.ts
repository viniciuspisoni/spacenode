// /api/push/subscription — autenticação, flag, validação e o dono da linha
// sempre vindo da sessão (nunca do corpo). Supabase e sessão simulados.

import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { browserSubscription, fakeAdmin, vapidKeys, type StoredRow } from './fixtures'

const USER = { id: '7d1c2b3a-4e5f-4a6b-8c7d-9e0f1a2b3c4d', email: 'arq@example.com' }
const ATTACKER = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  admin: null as unknown,
}))

vi.mock('@/lib/auth/request-user', () => ({
  getRequestUser: async () => ({ user: state.user, source: state.user ? 'cookie' : 'none' }),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => state.admin }))

import { DELETE, GET, POST } from '@/app/api/push/subscription/route'

const keys = vapidKeys()
const URL_ = 'https://spacenode.app/api/push/subscription'
const req = (method: string, body?: unknown) => new NextRequest(URL_, {
  method,
  headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (Macintosh) Safari/605.1.15' },
  body: body === undefined ? undefined : JSON.stringify(body),
})

function enable() {
  vi.stubEnv('WEB_PUSH_ENABLED', '1')
  vi.stubEnv('WEB_PUSH_VAPID_PUBLIC_KEY', keys.publicKey)
  vi.stubEnv('WEB_PUSH_VAPID_PRIVATE_KEY', keys.privateKey)
  vi.stubEnv('WEB_PUSH_SUBJECT', 'mailto:suporte@spacenode.app')
}

let rows: StoredRow[]
let db: ReturnType<typeof fakeAdmin>

beforeEach(() => {
  state.user = USER
  rows = []
  db = fakeAdmin(rows)
  state.admin = db.admin
})
afterEach(() => vi.unstubAllEnvs())

describe('GET', () => {
  it('exige sessão', async () => {
    state.user = null
    expect((await GET(req('GET'))).status).toBe(401)
  })

  it('desligado: enabled=false e nenhuma chave', async () => {
    vi.stubEnv('WEB_PUSH_ENABLED', '')
    const res = await GET(req('GET'))
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ enabled: false, publicKey: null })
  })

  it('ligado: entrega só a chave PÚBLICA', async () => {
    enable()
    const body = await (await GET(req('GET'))).json()
    expect(body).toEqual({ enabled: true, publicKey: keys.publicKey })
    expect(JSON.stringify(body)).not.toContain(keys.privateKey)
  })
})

describe('POST', () => {
  it('exige sessão antes de qualquer coisa', async () => {
    state.user = null
    enable()
    expect((await POST(req('POST', { subscription: browserSubscription() }))).status).toBe(401)
    expect(db.calls.upserts).toHaveLength(0)
  })

  it('com a flag desligada não grava', async () => {
    const res = await POST(req('POST', { subscription: browserSubscription() }))
    expect(res.status).toBe(404)
    expect(db.calls.upserts).toHaveLength(0)
  })

  it('recusa inscrição inválida (endpoint fora dos serviços de push)', async () => {
    enable()
    const res = await POST(req('POST', { subscription: browserSubscription('https://evil.example/hook') }))
    expect(res.status).toBe(400)
    expect(db.calls.upserts).toHaveLength(0)
  })

  it('grava pelo endpoint com o usuário da SESSÃO, ignorando user_id no corpo', async () => {
    enable()
    const sub = browserSubscription('https://web.push.apple.com/QGuQyavXutnMH')
    const res = await POST(req('POST', { subscription: sub, user_id: ATTACKER }))
    expect(res.status).toBe(200)
    expect(db.calls.upserts).toHaveLength(1)
    const { row, options } = db.calls.upserts[0]
    expect(options).toEqual({ onConflict: 'endpoint' })
    expect(row).toMatchObject({
      user_id: USER.id,
      endpoint: sub.endpoint,
      p256dh: sub.keys.p256dh,
      auth: sub.keys.auth,
      user_agent: 'Mozilla/5.0 (Macintosh) Safari/605.1.15',
    })
  })

  it('poda os aparelhos além do teto (os mais antigos)', async () => {
    enable()
    for (let i = 0; i < 12; i++) {
      rows.push({ id: `r${i}`, user_id: USER.id, endpoint: `https://fcm.googleapis.com/fcm/send/${i}`, p256dh: 'x', auth: 'y' })
    }
    await POST(req('POST', { subscription: browserSubscription() }))
    expect(db.calls.deletedIds).toEqual([['r10', 'r11']])
  })
})

describe('DELETE', () => {
  it('apaga só a linha deste navegador E deste usuário', async () => {
    const res = await DELETE(req('DELETE', { endpoint: 'https://fcm.googleapis.com/fcm/send/a' }))
    expect(res.status).toBe(200)
    expect(db.calls.deletedBy).toEqual([{ endpoint: 'https://fcm.googleapis.com/fcm/send/a', user_id: USER.id }])
  })

  it('funciona com a flag desligada (desligar avisos é sempre permitido)', async () => {
    vi.stubEnv('WEB_PUSH_ENABLED', '')
    expect((await DELETE(req('DELETE', { endpoint: 'https://fcm.googleapis.com/fcm/send/a' }))).status).toBe(200)
  })

  it('exige sessão e endpoint', async () => {
    expect((await DELETE(req('DELETE', {}))).status).toBe(400)
    state.user = null
    expect((await DELETE(req('DELETE', { endpoint: 'https://fcm.googleapis.com/fcm/send/a' }))).status).toBe(401)
  })
})
