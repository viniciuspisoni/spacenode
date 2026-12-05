// Web Push · configuração. SERVER-ONLY (lê a chave privada VAPID).
//
// Tudo atrás de WEB_PUSH_ENABLED=1 (mesma convenção do UPSCALE3_ENABLED).
// Desligado, ou com qualquer chave faltando ou fora do formato, a função
// devolve null e o resto do Web Push vira no-op: a rota de inscrição diz
// "desligado" para o browser (que então nem oferece os avisos) e nenhum
// envio é tentado. Fail-closed: nunca manda com chave meia-boca.
//
// Variáveis (Vercel, servidor, NUNCA NEXT_PUBLIC_):
//   WEB_PUSH_ENABLED=1
//   WEB_PUSH_VAPID_PUBLIC_KEY   base64url, 65 bytes (P-256 sem compressão)
//   WEB_PUSH_VAPID_PRIVATE_KEY  base64url, 32 bytes
//   WEB_PUSH_SUBJECT            mailto:… ou https://… (contato que os
//                               serviços de push usam se algo der errado)
//
// A chave PÚBLICA chega ao browser por GET /api/push/subscription, e não por
// NEXT_PUBLIC_: assim ligar/desligar e trocar as chaves não exige rebuild.

export interface WebPushConfig {
  publicKey: string
  privateKey: string
  subject: string
}

const B64URL_RE = /^[A-Za-z0-9_-]+$/

/** Bytes de um base64url sem padding; null se o texto não for base64url. */
export function base64UrlBytes(value: string): Buffer | null {
  if (!B64URL_RE.test(value)) return null
  return Buffer.from(value, 'base64url')
}

export function isVapidPublicKey(value: string): boolean {
  const bytes = base64UrlBytes(value)
  return !!bytes && bytes.length === 65 && bytes[0] === 0x04
}

export function isVapidPrivateKey(value: string): boolean {
  const bytes = base64UrlBytes(value)
  return !!bytes && bytes.length === 32
}

export function isVapidSubject(value: string): boolean {
  if (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return true
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

let warnedMisconfigured = false

export function webPushConfig(env: NodeJS.ProcessEnv = process.env): WebPushConfig | null {
  if (env.WEB_PUSH_ENABLED !== '1') return null
  const publicKey = env.WEB_PUSH_VAPID_PUBLIC_KEY?.trim() ?? ''
  const privateKey = env.WEB_PUSH_VAPID_PRIVATE_KEY?.trim() ?? ''
  const subject = env.WEB_PUSH_SUBJECT?.trim() ?? ''
  if (!isVapidPublicKey(publicKey) || !isVapidPrivateKey(privateKey) || !isVapidSubject(subject)) {
    // Flag ligada com chave errada: avisa uma vez por instância (sem vazar a
    // chave) e segue desligado.
    if (!warnedMisconfigured) {
      warnedMisconfigured = true
      console.warn('[push] WEB_PUSH_ENABLED=1, mas as chaves VAPID ou o WEB_PUSH_SUBJECT estão ausentes ou inválidos. Web Push segue desligado.', {
        publicKey: isVapidPublicKey(publicKey),
        privateKey: isVapidPrivateKey(privateKey),
        subject: isVapidSubject(subject),
      })
    }
    return null
  }
  return { publicKey, privateKey, subject }
}
