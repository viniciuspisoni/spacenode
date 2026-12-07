// Acesso ao link público do pack (/p/[slug]): senha opcional + validade.
//
// Server-only. A senha fica em packs.password_hash (scrypt com salt próprio,
// formato "scrypt$<salt hex>$<hash hex>"). Quem acerta a senha recebe um cookie
// httpOnly cujo valor é um HMAC preso ao pack E ao hash atual: trocar ou
// remover a senha invalida todos os cookies já emitidos, sem tabela de sessão.

import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'crypto'

export const PACK_PASSWORD_MIN = 4
export const PACK_PASSWORD_MAX = 64
export const PACK_COOKIE_MAX_AGE = 60 * 60 * 24 * 7
export const PACK_VALIDITY_DAYS = [7, 30, 90] as const
export const PACK_DEFAULT_VALIDITY_DAYS = 90

export function packCookieName(token: string): string {
  return `sn_pack_${token}`
}

export function isValidPackValidity(days: unknown): days is (typeof PACK_VALIDITY_DAYS)[number] {
  return PACK_VALIDITY_DAYS.some(d => d === days)
}

export function hashPackPassword(password: string): string {
  const salt = randomBytes(16)
  const hash = scryptSync(password, salt, 32)
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`
}

export function verifyPackPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split('$')
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false
  const expected = Buffer.from(hashHex, 'hex')
  const actual = scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length)
  return timingSafeEqual(actual, expected)
}

function accessSecret(): string {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!secret) throw new Error('SUPABASE_SERVICE_ROLE_KEY ausente')
  return secret
}

export function packAccessValue(packId: string, passwordHash: string): string {
  return createHmac('sha256', accessSecret()).update(`pack-access:${packId}:${passwordHash}`).digest('hex')
}

export function hasPackAccess(packId: string, passwordHash: string, cookieValue: string | undefined): boolean {
  if (!cookieValue) return false
  const expected = Buffer.from(packAccessValue(packId, passwordHash))
  const actual = Buffer.from(cookieValue)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
