// Web Push · validação da inscrição que o browser manda (PushSubscription.toJSON()).
// Lógica pura, sem rede; usada pela rota /api/push/subscription.
//
// O endpoint é para onde o NOSSO servidor faz POST na hora de avisar. Por
// isso ele só é aceito se apontar para um serviço de push conhecido, em
// HTTPS, sem credencial nem porta: sem isso, qualquer conta poderia cadastrar
// um endereço interno ou de terceiros e usar o servidor da SpaceNode para
// disparar requisições até lá.

import { base64UrlBytes } from './config'

/** Serviços de push dos navegadores que atendemos (sufixos de domínio). */
export const PUSH_SERVICE_HOSTS = [
  'fcm.googleapis.com',          // Chrome, Edge Android, Opera, Brave, Samsung
  'android.googleapis.com',      // FCM legado
  'push.services.mozilla.com',   // Firefox
  'push.apple.com',              // Safari no macOS 13+ e iPhone/iPad 16.4+ (web.push.apple.com)
  'notify.windows.com',          // Edge no Windows (WNS)
] as const

export const MAX_ENDPOINT_LENGTH = 2048

export interface PushSubscriptionInput {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

export type ParseResult =
  | { ok: true; value: PushSubscriptionInput }
  | { ok: false; reason: string }

export function isAllowedPushHost(host: string): boolean {
  const h = host.toLowerCase()
  return PUSH_SERVICE_HOSTS.some(s => h === s || h.endsWith(`.${s}`))
}

export function isPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || !endpoint || endpoint.length > MAX_ENDPOINT_LENGTH) return false
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    isAllowedPushHost(url.hostname)
}

/** Chave pública P-256 do browser: 65 bytes, ponto não comprimido (0x04). */
function isP256dh(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const bytes = base64UrlBytes(value.replace(/=+$/, ''))
  return !!bytes && bytes.length === 65 && bytes[0] === 0x04
}

/** Segredo de autenticação do browser: 16 bytes. */
function isAuthSecret(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const bytes = base64UrlBytes(value.replace(/=+$/, ''))
  return !!bytes && bytes.length === 16
}

export function parsePushSubscription(raw: unknown): ParseResult {
  if (!raw || typeof raw !== 'object') return { ok: false, reason: 'inscrição ausente' }
  const r = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } | null }
  if (!isPushEndpoint(r.endpoint)) return { ok: false, reason: 'endpoint inválido' }
  const keys = r.keys && typeof r.keys === 'object' ? r.keys : null
  if (!keys || !isP256dh(keys.p256dh)) return { ok: false, reason: 'chave p256dh inválida' }
  if (!isAuthSecret(keys.auth)) return { ok: false, reason: 'chave auth inválida' }
  return {
    ok: true,
    value: {
      endpoint: r.endpoint,
      // Guarda sem padding: é o formato do toJSON() e o que o web-push lê.
      keys: { p256dh: keys.p256dh.replace(/=+$/, ''), auth: keys.auth.replace(/=+$/, '') },
    },
  }
}
