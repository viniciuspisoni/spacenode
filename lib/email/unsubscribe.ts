// Link de descadastro dos e-mails de novidades e ofertas (só servidor).
//
// O link leva o id da conta e uma assinatura HMAC-SHA256 com
// EMAIL_UNSUBSCRIBE_SECRET: funciona sem login (quem abre o e-mail no celular
// não está logado) e ninguém consegue descadastrar outra conta trocando o id.
// O único efeito possível do link é SAIR da lista, nunca entrar.
//
// Dois endereços, os dois com o mesmo par u/t:
//   • página  /email/descadastrar — o link no rodapé. Abrir não descadastra
//     (antivírus e pré-visualização abrem links); um botão envia o POST.
//   • um clique /api/email/unsubscribe — o cabeçalho List-Unsubscribe
//     (RFC 8058): Gmail e outros fazem o POST direto pelo botão deles.
//
// Sem o segredo (ou com segredo curto) não há link, e então nenhum e-mail de
// novidades pode sair: ver unsubscribeLinks.

import { createHmac, timingSafeEqual } from 'node:crypto'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MIN_SECRET_LENGTH = 32

function secretOrNull(secret: string | undefined): string | null {
  return secret && secret.length >= MIN_SECRET_LENGTH ? secret : null
}

function sign(userId: string, secret: string): string {
  return createHmac('sha256', secret).update(`spacenode:email-unsubscribe:v1:${userId.toLowerCase()}`).digest('base64url')
}

export function unsubscribeToken(userId: string, secret = process.env.EMAIL_UNSUBSCRIBE_SECRET): string | null {
  const key = secretOrNull(secret)
  if (!key || !UUID.test(userId)) return null
  return sign(userId, key)
}

/** O par u/t é desta conta? Compara em tempo constante. */
export function verifyUnsubscribeToken(
  userId: string | null | undefined,
  token: string | null | undefined,
  secret = process.env.EMAIL_UNSUBSCRIBE_SECRET,
): boolean {
  const key = secretOrNull(secret)
  if (!key || !userId || !token || !UUID.test(userId)) return false
  const expected = Buffer.from(sign(userId, key))
  const given = Buffer.from(token)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/** Os dois endereços do descadastro; null sem segredo configurado. */
export function unsubscribeLinks(
  appUrl: string | null | undefined,
  userId: string,
  secret = process.env.EMAIL_UNSUBSCRIBE_SECRET,
): { page: string; oneClick: string } | null {
  const token = unsubscribeToken(userId, secret)
  if (!token) return null
  const origin = (appUrl || 'https://spacenode.app').trim().replace(/\/+$/, '')
  const query = `u=${encodeURIComponent(userId.toLowerCase())}&t=${encodeURIComponent(token)}`
  return { page: `${origin}/email/descadastrar?${query}`, oneClick: `${origin}/api/email/unsubscribe?${query}` }
}

/** Cabeçalhos de descadastro em um clique (RFC 8058), exigidos pelo Gmail e
 * pelo Yahoo para mensagens de marketing. Usar em todo e-mail de novidades. */
export function unsubscribeHeaders(oneClickUrl: string): Record<string, string> {
  return {
    'List-Unsubscribe': `<${oneClickUrl}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  }
}
