// Fixtures do Web Push: inscrições com chaves de verdade (geradas localmente,
// sem rede) e um admin falso do Supabase que só entende o que lib/push usa.

import { createECDH, randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { generateVAPIDKeys } from 'web-push'

/** Inscrição no formato do PushSubscription.toJSON() do browser. */
export function browserSubscription(endpoint = 'https://fcm.googleapis.com/fcm/send/abc123:def') {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  return {
    endpoint,
    expirationTime: null,
    keys: {
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
  }
}

/** Par VAPID válido, gerado pela própria biblioteca (local, sem rede). */
export function vapidKeys() {
  return generateVAPIDKeys()
}

export interface StoredRow {
  id: string
  user_id: string
  endpoint: string
  p256dh: string
  auth: string
}

/** Admin falso: select/eq/order/limit/range, delete().in/eq e upsert. */
export function fakeAdmin(rows: StoredRow[], opts: { readError?: { code: string; message: string } } = {}) {
  const calls = {
    deletedIds: [] as string[][],
    deletedBy: [] as Array<Record<string, string>>,
    upserts: [] as Array<{ row: Record<string, unknown>; options: unknown }>,
    reads: [] as Array<Record<string, string>>,
  }
  const from = (table: string) => {
    if (table !== 'web_push_subscriptions') throw new Error(`tabela inesperada: ${table}`)
    const filters: Record<string, string> = {}
    const select = () => {
      const chain = {
        eq(col: string, value: string) { filters[col] = value; return chain },
        order() { return chain },
        limit: async (n: number) => {
          calls.reads.push({ ...filters })
          if (opts.readError) return { data: null, error: opts.readError }
          return { data: rows.filter(r => !filters.user_id || r.user_id === filters.user_id).slice(0, n), error: null }
        },
        range: async (from: number, to: number) => {
          calls.reads.push({ ...filters })
          return { data: rows.filter(r => r.user_id === filters.user_id).slice(from, to + 1), error: null }
        },
      }
      return chain
    }
    return {
      select,
      upsert: async (row: Record<string, unknown>, options: unknown) => {
        calls.upserts.push({ row, options })
        return { error: null }
      },
      delete: () => {
        const by: Record<string, string> = {}
        const chain = {
          in: async (_col: string, ids: string[]) => { calls.deletedIds.push(ids); return { error: null } },
          eq(col: string, value: string) {
            by[col] = value
            if (Object.keys(by).length === 1) return chain
            calls.deletedBy.push({ ...by })
            return Promise.resolve({ error: null })
          },
        }
        return chain
      },
    }
  }
  return { admin: { from } as unknown as SupabaseClient, calls }
}
