// lib/spaces/identity-form.ts
//
// Regras dos campos da Identidade do escritório. Sem import de server: o
// IdentityEditor (client) e a rota PUT /api/users/me/identity usam as mesmas
// funções, então o que o editor aceita é exatamente o que o servidor grava.
//
// Antes (até dez/2026) o servidor gravava qualquer texto, de qualquer tamanho:
// e-mail sem @, "instagram.com/x" sem https (o link quebrava) e nome com
// milhares de caracteres estourando o cabeçalho do link do cliente.

export const IDENTITY_LIMITS = {
  name:     80,
  subtitle: 90,
  email:    120,
  social:   200,
  footer:   160,
} as const

const EMAIL_RE  = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const HANDLE_RE = /^[a-z0-9._]{1,30}$/i
const HEX_RE    = /^#[0-9a-f]{6}$/i

/** Espaços em volta fora e espaços repetidos viram um só. */
export function cleanText(v: string): string {
  return v.replace(/\s+/g, ' ').trim()
}

export function isValidEmail(v: string): boolean {
  return EMAIL_RE.test(v)
}

/** Aceita #RGB e #RRGGBB (com ou sem #). Devolve #RRGGBB minúsculo ou null. */
export function normalizeHex(v: string): string | null {
  const raw = v.trim().replace(/^#/, '')
  const full = /^[0-9a-f]{3}$/i.test(raw) ? raw.split('').map(c => c + c).join('') : raw
  const hex = `#${full}`.toLowerCase()
  return HEX_RE.test(hex) ? hex : null
}

export interface SocialLink {
  /** O que aparece no link do cliente: "@escritorio" ou "escritorio.com.br". */
  label: string
  /** Para onde o clique leva (sempre https). */
  href: string
}

/**
 * "@perfil", "instagram.com/perfil", "https://site.com" ou "site.com.br"
 * → { label, href }. Qualquer outra coisa → null.
 */
export function parseSocialLink(input: string | null | undefined): SocialLink | null {
  const v = (input ?? '').trim()
  if (!v) return null

  if (v.startsWith('@')) {
    const handle = v.slice(1)
    if (!HANDLE_RE.test(handle)) return null
    return { label: `@${handle}`, href: `https://instagram.com/${handle}` }
  }

  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const host = url.hostname.replace(/^www\./, '')
  if (!host.includes('.') || host.endsWith('.')) return null

  if (host === 'instagram.com') {
    const handle = url.pathname.split('/').filter(Boolean)[0] ?? ''
    if (!HANDLE_RE.test(handle)) return null
    return { label: `@${handle}`, href: `https://instagram.com/${handle}` }
  }

  url.protocol = 'https:'
  const path = url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '')
  return { label: `${host}${path}`, href: url.toString() }
}

export interface IdentityTextInput {
  name:     string
  subtitle: string
  email:    string
  social:   string
  footer:   string
}

export type IdentityField = keyof IdentityTextInput

export interface IdentityTextResult {
  values: {
    name:           string
    subtitle:       string | null
    email_contact:  string | null
    social_link:    string | null
    footer_message: string | null
  }
  errors: Partial<Record<IdentityField, string>>
}

/**
 * Limpa e confere os textos. Campo opcional vazio vira null (o link do
 * cliente esconde a linha). O social é gravado já com https, para o link
 * nunca sair quebrado.
 */
export function normalizeIdentityText(input: IdentityTextInput): IdentityTextResult {
  const errors: IdentityTextResult['errors'] = {}

  const name     = cleanText(input.name)
  const subtitle = cleanText(input.subtitle)
  const email    = input.email.trim().toLowerCase()
  const socialIn = input.social.trim()
  const footer   = cleanText(input.footer)

  if (!name) errors.name = 'Informe o nome do escritório.'
  else if (name.length > IDENTITY_LIMITS.name) errors.name = `Até ${IDENTITY_LIMITS.name} caracteres.`

  if (subtitle.length > IDENTITY_LIMITS.subtitle) errors.subtitle = `Até ${IDENTITY_LIMITS.subtitle} caracteres.`

  if (email.length > IDENTITY_LIMITS.email) errors.email = `Até ${IDENTITY_LIMITS.email} caracteres.`
  else if (email && !isValidEmail(email)) errors.email = 'Confira o e-mail: ex. contato@escritorio.com.'

  let social: string | null = null
  if (socialIn.length > IDENTITY_LIMITS.social) {
    errors.social = `Até ${IDENTITY_LIMITS.social} caracteres.`
  } else if (socialIn) {
    const parsed = parseSocialLink(socialIn)
    if (!parsed) errors.social = 'Use @perfil do Instagram ou o endereço do site.'
    else social = socialIn.startsWith('@') ? parsed.label : parsed.href
  }

  if (footer.length > IDENTITY_LIMITS.footer) errors.footer = `Até ${IDENTITY_LIMITS.footer} caracteres.`

  return {
    values: {
      name,
      subtitle:       subtitle || null,
      email_contact:  email || null,
      social_link:    social,
      footer_message: footer || null,
    },
    errors,
  }
}
