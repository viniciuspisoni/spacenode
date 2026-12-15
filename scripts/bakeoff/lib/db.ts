// scripts/bakeoff/lib/db.ts
//
// Acesso SOMENTE LEITURA ao banco de produção (regra de segurança da spec).
//
// O cliente usa a service_role do .env.local, que pode escrever. Por isso a
// trava não é de convenção: o `fetch` do cliente recusa qualquer requisição
// que não seja GET/HEAD e qualquer chamada de função (/rpc/ — é por onde sai
// o débito de nodes). Um insert, update, delete ou rpc escrito por engano
// neste harness falha ANTES de chegar no Supabase.

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

export class ReadOnlyViolationError extends Error {
  constructor(method: string, pathname: string) {
    super(`bake-off: banco só leitura — ${method} ${pathname} bloqueado`)
    this.name = 'ReadOnlyViolationError'
  }
}

export const readOnlyFetch: typeof fetch = async (input, init) => {
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const { pathname } = new URL(href)
  if (method !== 'GET' && method !== 'HEAD') throw new ReadOnlyViolationError(method, pathname)
  if (pathname.includes('/rpc/')) throw new ReadOnlyViolationError(method, pathname)
  return fetch(input, init)
}

let client: SupabaseClient | null = null

export function readOnlyDb(): SupabaseClient {
  if (client) return client
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!url || !key) throw new Error('bake-off: NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY ausentes no .env.local')
  client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: readOnlyFetch },
  })
  return client
}
