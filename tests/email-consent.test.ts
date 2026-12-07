import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import type { PGlite } from '@electric-sql/pglite'
import { EMAIL_NOTICE_VERSION, canReceiveMarketingEmail, parseEmailPreferenceInput } from '@/lib/email/consent'
import { unsubscribeHeaders, unsubscribeLinks, unsubscribeToken, verifyUnsubscribeToken } from '@/lib/email/unsubscribe'
import { applyMigration, createSupabaseLikeDb } from './helpers/pglite-supabase'

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), upsert: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: mocks.getUser } }) }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: () => ({ upsert: mocks.upsert }) }) }))
import { PUT } from '@/app/api/users/me/email-preferences/route'
import { POST } from '@/app/api/email/unsubscribe/route'

const SECRET = 'segredo-de-teste-com-mais-de-32-caracteres'
const USER = '3f6c2a1e-8b7d-4c5e-9a10-1b2c3d4e5f60'
const OTHER = '9e8d7c6b-5a49-4382-a716-151413121110'
const input = { marketing_opt_in: true, notice_version: EMAIL_NOTICE_VERSION, source: 'dashboard' }

describe('escolha de e-mail vinda do navegador', () => {
  it('aceita só as três chaves, com o texto vigente e origem do navegador', () => {
    expect(parseEmailPreferenceInput(input)).toEqual(input)
    expect(parseEmailPreferenceInput({ ...input, marketing_opt_in: false, source: 'signup' })).toMatchObject({ marketing_opt_in: false })
    expect(parseEmailPreferenceInput({ ...input, source: 'account' })).not.toBeNull()
  })
  it('recusa identidade, datas, texto antigo e descadastro forjado', () => {
    for (const bad of [
      { ...input, user_id: OTHER },
      { ...input, updated_at: '2000-01-01' },
      { ...input, notice_version: '2020-01-01-v0' },
      { ...input, source: 'unsubscribe_link' },
      { ...input, marketing_opt_in: 'true' },
      { marketing_opt_in: true, notice_version: EMAIL_NOTICE_VERSION },
      null, [], 'sim', 1,
    ]) expect(parseEmailPreferenceInput(bad)).toBeNull()
  })
  it('sem escolha registrada, não envia', () => {
    expect(canReceiveMarketingEmail(null)).toBe(false)
    expect(canReceiveMarketingEmail(undefined)).toBe(false)
    expect(canReceiveMarketingEmail({ marketing_opt_in: false })).toBe(false)
    expect(canReceiveMarketingEmail({ marketing_opt_in: true })).toBe(true)
  })
})

describe('link de descadastro', () => {
  it('assina o id da conta e confere em tempo constante', () => {
    const token = unsubscribeToken(USER, SECRET)!
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(verifyUnsubscribeToken(USER, token, SECRET)).toBe(true)
    expect(verifyUnsubscribeToken(USER.toUpperCase(), token, SECRET)).toBe(true)
  })
  it('não serve para outra conta, nem adulterado, nem com outro segredo', () => {
    const token = unsubscribeToken(USER, SECRET)!
    expect(verifyUnsubscribeToken(OTHER, token, SECRET)).toBe(false)
    expect(verifyUnsubscribeToken(USER, token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A'), SECRET)).toBe(false)
    expect(verifyUnsubscribeToken(USER, token + 'x', SECRET)).toBe(false)
    expect(verifyUnsubscribeToken(USER, token, `${SECRET}-outro`)).toBe(false)
    expect(verifyUnsubscribeToken(USER, '', SECRET)).toBe(false)
    expect(verifyUnsubscribeToken(null, token, SECRET)).toBe(false)
    expect(verifyUnsubscribeToken('nao-e-uuid', token, SECRET)).toBe(false)
  })
  it('sem segredo (ou curto) não há link, e então não há envio', () => {
    expect(unsubscribeToken(USER, undefined)).toBeNull()
    expect(unsubscribeToken(USER, 'curto')).toBeNull()
    expect(unsubscribeLinks('https://spacenode.app', USER, 'curto')).toBeNull()
    expect(verifyUnsubscribeToken(USER, unsubscribeToken(USER, SECRET), 'curto')).toBe(false)
  })
  it('monta a página e o um clique no mesmo domínio, com os cabeçalhos da RFC 8058', () => {
    const links = unsubscribeLinks('https://app.exemplo.com/ ', USER, SECRET)!
    const token = encodeURIComponent(unsubscribeToken(USER, SECRET)!)
    expect(links.page).toBe(`https://app.exemplo.com/email/descadastrar?u=${USER}&t=${token}`)
    expect(links.oneClick).toBe(`https://app.exemplo.com/api/email/unsubscribe?u=${USER}&t=${token}`)
    expect(unsubscribeLinks(undefined, USER, SECRET)!.page.startsWith('https://spacenode.app/email/descadastrar?')).toBe(true)
    expect(unsubscribeHeaders(links.oneClick)).toEqual({
      'List-Unsubscribe': `<${links.oneClick}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    })
  })
})

describe('PUT /api/users/me/email-preferences', () => {
  function request(body: unknown = input, { origin = 'https://spacenode.app', type = 'application/json' } = {}) {
    return new NextRequest('https://spacenode.app/api/users/me/email-preferences', { method: 'PUT',
      headers: { origin, 'content-type': type }, body: typeof body === 'string' ? body : JSON.stringify(body) })
  }
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER } }, error: null })
    mocks.upsert.mockResolvedValue({ error: null })
  })

  it('grava para o dono da sessão, com a origem e o texto vigente', async () => {
    const response = await PUT(request())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(mocks.upsert).toHaveBeenCalledWith({
      user_id: USER, marketing_opt_in: true, notice_version: EMAIL_NOTICE_VERSION, source: 'dashboard',
    }, { onConflict: 'user_id' })
  })
  it('recusa outra origem e outro formato antes de olhar a sessão', async () => {
    expect((await PUT(request(input, { origin: 'https://outro.exemplo' }))).status).toBe(403)
    expect((await PUT(request(input, { type: 'text/plain' }))).status).toBe(415)
    expect(mocks.getUser).not.toHaveBeenCalled()
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
  it('não grava sem sessão', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null })
    expect((await PUT(request())).status).toBe(401)
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
  it('recusa outra conta, corpo inválido e corpo grande', async () => {
    expect((await PUT(request({ ...input, user_id: OTHER }))).status).toBe(400)
    expect((await PUT(request('{nao e json'))).status).toBe(400)
    expect((await PUT(request({ ...input, source: 'x'.repeat(600) }))).status).toBe(413)
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
  it('falha sem expor detalhe do banco', async () => {
    mocks.upsert.mockResolvedValue({ error: { message: 'detalhe interno', code: '42P01' } })
    const response = await PUT(request())
    expect(response.status).toBe(503)
    expect(JSON.stringify(await response.json())).not.toContain('detalhe interno')
  })
})

describe('POST /api/email/unsubscribe', () => {
  const previous = process.env.EMAIL_UNSUBSCRIBE_SECRET
  function request(userId: string, token: string, body?: string) {
    const url = `https://spacenode.app/api/email/unsubscribe?u=${encodeURIComponent(userId)}&t=${encodeURIComponent(token)}`
    return new NextRequest(url, { method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body ?? '' })
  }
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.EMAIL_UNSUBSCRIBE_SECRET = SECRET
    mocks.upsert.mockResolvedValue({ error: null })
  })
  afterAll(() => {
    if (previous === undefined) delete process.env.EMAIL_UNSUBSCRIBE_SECRET
    else process.env.EMAIL_UNSUBSCRIBE_SECRET = previous
  })

  it('o botão da página tira da lista e volta com a confirmação', async () => {
    const token = unsubscribeToken(USER)!
    const response = await POST(request(USER, token))
    expect(response.status).toBe(303)
    const location = new URL(response.headers.get('location')!)
    expect(location.pathname).toBe('/email/descadastrar')
    expect(location.searchParams.get('feito')).toBe('1')
    expect(location.searchParams.get('u')).toBe(USER)
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({
      user_id: USER, marketing_opt_in: false, source: 'unsubscribe_link',
    }), { onConflict: 'user_id' })
  })
  it('o um clique do provedor de e-mail responde 200 sem redirecionar', async () => {
    const response = await POST(request(USER, unsubscribeToken(USER)!, 'List-Unsubscribe=One-Click'))
    expect(response.status).toBe(200)
    expect(response.headers.get('location')).toBeNull()
    expect(mocks.upsert).toHaveBeenCalledTimes(1)
  })
  it('link de outra conta ou adulterado não grava nada', async () => {
    const forged = await POST(request(OTHER, unsubscribeToken(USER)!))
    expect(forged.status).toBe(303)
    expect(new URL(forged.headers.get('location')!).searchParams.get('erro')).toBe('1')
    expect((await POST(request(USER, 'abc', 'List-Unsubscribe=One-Click'))).status).toBe(400)
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
  it('sem o segredo configurado, nenhum link vale', async () => {
    const token = unsubscribeToken(USER)!
    delete process.env.EMAIL_UNSUBSCRIBE_SECRET
    expect((await POST(request(USER, token, 'List-Unsubscribe=One-Click'))).status).toBe(400)
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
  it('falha do banco avisa para tentar de novo', async () => {
    mocks.upsert.mockResolvedValue({ error: { message: 'fora do ar', code: '08006' } })
    const page = await POST(request(USER, unsubscribeToken(USER)!))
    expect(new URL(page.headers.get('location')!).searchParams.get('erro')).toBe('1')
    expect((await POST(request(USER, unsubscribeToken(USER)!, 'List-Unsubscribe=One-Click'))).status).toBe(503)
  })
  it('conta já excluída conta como fora da lista', async () => {
    mocks.upsert.mockResolvedValue({ error: { message: 'violates foreign key', code: '23503' } })
    expect((await POST(request(USER, unsubscribeToken(USER)!, 'List-Unsubscribe=One-Click'))).status).toBe(200)
  })
})

describe('migration 20261207120000_email_marketing_consent', () => {
  let db: PGlite
  const A = '11111111-1111-4111-8111-111111111111'
  const B = '22222222-2222-4222-8222-222222222222'

  async function asUser(id: string) {
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${id}', false);`)
  }
  async function asServer() {
    await db.exec(`reset role; set role service_role;`)
  }
  async function asOwner() {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`)
  }
  // O mesmo SQL que o upsert do supabase-js gera (ON CONFLICT ... DO UPDATE).
  async function save(id: string, optIn: boolean, source: string, version = EMAIL_NOTICE_VERSION) {
    await db.query(
      `insert into public.email_preferences (user_id, marketing_opt_in, notice_version, source)
       values ($1, $2, $3, $4)
       on conflict (user_id) do update set marketing_opt_in = excluded.marketing_opt_in,
         notice_version = excluded.notice_version, source = excluded.source`,
      [id, optIn, version, source],
    )
  }
  async function events(id: string) {
    const { rows } = await db.query<{ marketing_opt_in: boolean; source: string }>(
      'select marketing_opt_in, source from public.email_preference_events where user_id = $1 order by id', [id])
    return rows
  }

  beforeAll(async () => {
    db = await createSupabaseLikeDb([])
    await applyMigration(db, 'supabase/migrations/20261207120000_email_marketing_consent.sql')
    // No Supabase o service_role ignora RLS; aqui também, para testar os grants.
    await db.exec(`alter role service_role bypassrls;
      insert into auth.users (id, email) values ('${A}', 'a@exemplo.com'), ('${B}', 'b@exemplo.com');`)
  }, 30_000)
  afterAll(async () => { await db?.close() })

  it('o servidor grava, e o histórico só cresce quando a escolha muda', async () => {
    await asServer()
    await save(A, true, 'dashboard')
    await save(A, true, 'account')
    expect(await events(A)).toEqual([{ marketing_opt_in: true, source: 'dashboard' }])
    await save(A, false, 'unsubscribe_link')
    await save(A, false, 'unsubscribe_link')
    expect(await events(A)).toEqual([
      { marketing_opt_in: true, source: 'dashboard' },
      { marketing_opt_in: false, source: 'unsubscribe_link' },
    ])
    await save(A, false, 'account', '2027-01-01-v2')
    expect(await events(A)).toHaveLength(3)
    await save(B, false, 'signup')
    await asOwner()
  })

  it('as datas vêm do banco, não de quem grava', async () => {
    await asServer()
    await db.query(`update public.email_preferences set created_at = '2000-01-01', updated_at = '2000-01-01' where user_id = $1`, [B])
    const { rows } = await db.query<{ created: number; updated: number }>(
      `select extract(year from created_at)::int as created, extract(year from updated_at)::int as updated
       from public.email_preferences where user_id = $1`, [B])
    expect(rows[0].created).toBeGreaterThan(2000)
    expect(rows[0].updated).toBeGreaterThan(2000)
    await asOwner()
  })

  it('cada conta lê só as próprias linhas e não grava direto', async () => {
    await asUser(A)
    const prefs = await db.query<{ user_id: string }>('select user_id from public.email_preferences')
    expect(prefs.rows.map(r => r.user_id)).toEqual([A])
    const history = await db.query<{ user_id: string }>('select user_id from public.email_preference_events')
    expect(new Set(history.rows.map(r => r.user_id))).toEqual(new Set([A]))
    await expect(db.query(`update public.email_preferences set marketing_opt_in = true where user_id = '${A}'`)).rejects.toThrow()
    await expect(db.query(`insert into public.email_preference_events (user_id, marketing_opt_in, notice_version, source)
      values ('${A}', true, '${EMAIL_NOTICE_VERSION}', 'account')`)).rejects.toThrow()
    await asOwner()
    await db.exec(`set role anon;`)
    await expect(db.query('select * from public.email_preferences')).rejects.toThrow()
    await asOwner()
  })

  it('não aceita origem desconhecida', async () => {
    await asServer()
    await expect(save(A, true, 'importacao')).rejects.toThrow()
    await asOwner()
  })

  it('excluir a conta apaga a escolha e o histórico', async () => {
    await asOwner()
    await db.query('delete from auth.users where id = $1', [A])
    const { rows } = await db.query<{ n: number }>(
      `select (select count(*) from public.email_preferences where user_id = $1)::int
            + (select count(*) from public.email_preference_events where user_id = $1)::int as n`, [A])
    expect(rows[0].n).toBe(0)
  })
})
