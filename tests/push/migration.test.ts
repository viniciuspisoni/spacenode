// Migration da tabela de inscrições (web_push_subscriptions), num Postgres de
// verdade em WASM (PGlite). NÃO aplica nada em produção.
//
// Protege: a RLS deixa cada conta ver e apagar só as próprias linhas; o
// browser (authenticated) não insere nem altera; anon não vê nada; o
// endpoint é único (um navegador = uma linha); só HTTPS; apagar a conta
// apaga as inscrições; reaplicar a migration não quebra.

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { applyMigration, createSupabaseLikeDb } from '../helpers/pglite-supabase'

const MIGRATION = 'supabase/migrations/20261205120000_web_push_subscriptions.sql'
const ANA = '11111111-1111-4111-8111-111111111111'
const BIA = '22222222-2222-4222-8222-222222222222'
const P256DH = 'B'.repeat(87)
const AUTH = 'a'.repeat(22)

async function as(db: PGlite, role: 'authenticated' | 'anon', userId: string | null, sql: string) {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${userId ?? ''}', false);`)
  try {
    return await db.query<{ endpoint: string }>(sql)
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`)
  }
}

const insert = (db: PGlite, userId: string, endpoint: string) => db.query(
  `insert into public.web_push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, $2, $3, $4)`,
  [userId, endpoint, P256DH, AUTH],
)

describe('migration web_push_subscriptions', () => {
  let db: PGlite

  beforeAll(async () => {
    db = await createSupabaseLikeDb([MIGRATION])
    await db.query(`insert into auth.users (id, email) values ($1, 'ana@x.test'), ($2, 'bia@x.test')`, [ANA, BIA])
    await insert(db, ANA, 'https://fcm.googleapis.com/fcm/send/ana')
    await insert(db, BIA, 'https://web.push.apple.com/bia')
  })

  afterAll(async () => { await db?.close() })

  it('cada conta vê só as próprias inscrições; anon não vê nada', async () => {
    expect((await as(db, 'authenticated', ANA, 'select endpoint from public.web_push_subscriptions')).rows)
      .toEqual([{ endpoint: 'https://fcm.googleapis.com/fcm/send/ana' }])
    await expect(as(db, 'anon', null, 'select endpoint from public.web_push_subscriptions'))
      .rejects.toThrow(/permission denied/)
  })

  it('o browser não insere nem altera (escrita é só do servidor)', async () => {
    await expect(as(db, 'authenticated', ANA,
      `insert into public.web_push_subscriptions (user_id, endpoint, p256dh, auth)
       values ('${ANA}', 'https://fcm.googleapis.com/fcm/send/x', '${P256DH}', '${AUTH}')`,
    )).rejects.toThrow(/permission denied/)
    await expect(as(db, 'authenticated', ANA,
      `update public.web_push_subscriptions set user_id = '${ANA}' where user_id = '${BIA}'`,
    )).rejects.toThrow(/permission denied/)
  })

  it('apagar só alcança a própria linha', async () => {
    await as(db, 'authenticated', ANA, `delete from public.web_push_subscriptions where user_id = '${BIA}'`)
    const { rows } = await db.query<{ n: number }>('select count(*)::int as n from public.web_push_subscriptions')
    expect(rows[0].n).toBe(2)
  })

  it('endpoint único e só HTTPS', async () => {
    await expect(insert(db, BIA, 'https://fcm.googleapis.com/fcm/send/ana')).rejects.toThrow(/web_push_subscriptions_endpoint_key/)
    await expect(insert(db, ANA, 'http://fcm.googleapis.com/fcm/send/y')).rejects.toThrow(/web_push_subscriptions_endpoint_https/)
  })

  it('o upsert do servidor passa o navegador para a conta que ativou por último', async () => {
    await db.query(
      `insert into public.web_push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, $2, $3, $4)
       on conflict (endpoint) do update set user_id = excluded.user_id, updated_at = now()`,
      [BIA, 'https://fcm.googleapis.com/fcm/send/ana', P256DH, AUTH],
    )
    const { rows } = await db.query<{ user_id: string }>(
      `select user_id from public.web_push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/ana'`,
    )
    expect(rows).toEqual([{ user_id: BIA }])
  })

  it('apagar a conta apaga as inscrições', async () => {
    await db.query('delete from auth.users where id = $1', [BIA])
    const { rows } = await db.query<{ n: number }>('select count(*)::int as n from public.web_push_subscriptions')
    expect(rows[0].n).toBe(0)
  })

  it('pode ser reaplicada', async () => {
    await expect(applyMigration(db, MIGRATION)).resolves.toBeUndefined()
  })
})
