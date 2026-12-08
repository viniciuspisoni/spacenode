// Peças comuns das rotas /api/admin/beta/*: corpo JSON, busca da conta pelo
// e-mail e o ritmo do check-in. Server-only.

import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CADENCES } from './access'

export const PRIVATE = { 'Cache-Control': 'private, no-store' }
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const fail = (error: string, status: number) => NextResponse.json({ error }, { status, headers: PRIVATE })

/** Corpo JSON de um pedido da própria origem, pequeno e em objeto; null se não for. */
export async function readJson(req: NextRequest): Promise<Record<string, unknown> | null> {
  if (req.headers.get('origin') !== new URL(req.url).origin) return null
  if (!req.headers.get('content-type')?.startsWith('application/json')) return null
  const raw = await req.text()
  if (raw.length > 2000) return null
  try {
    const body = JSON.parse(raw)
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null
  } catch {
    return null
  }
}

/** 7 ou 14; undefined quando o campo não veio; null quando veio errado. */
export function readCadence(value: unknown): number | null | undefined {
  if (value === undefined) return undefined
  return (CADENCES as readonly number[]).includes(value as number) ? (value as number) : null
}

export const readNote = (value: unknown) => String(value ?? '').trim().slice(0, 200) || null

const escapeLike = (s: string) => s.replace(/[\\%_]/g, m => `\\${m}`)

export type ProfileHit = { id: string; email: string | null; full_name: string | null }

/** A conta com esse e-mail (o do perfil pode ter vindo com maiúsculas do login do Google). */
export async function findProfileByEmail(admin: SupabaseClient, email: string): Promise<ProfileHit | null> {
  const { data } = await admin.from('profiles').select('id, email, full_name').eq('email', email).maybeSingle()
  if (data) return data as ProfileHit
  const { data: loose } = await admin.from('profiles').select('id, email, full_name').ilike('email', escapeLike(email)).limit(1).maybeSingle()
  return (loose as ProfileHit | null) ?? null
}
