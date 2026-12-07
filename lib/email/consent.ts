// Consentimento para novidades e ofertas por e-mail — regras puras, usadas no
// navegador e no servidor. Ver docs/EMAIL-CONSENTIMENTO.md.
//
// O texto que a pessoa aceita é versionado: o histórico do banco
// (email_preference_events.notice_version) aponta para EMAIL_NOTICE_VERSION.
// Se o SIGNIFICADO do texto mudar (outro canal, outro tipo de mensagem), crie
// uma versão nova e mantenha a anterior registrada aqui embaixo.
//
//   2026-12-07-v1: "Quero receber novidades e ofertas da SpaceNode por e-mail."

export const EMAIL_NOTICE_VERSION = '2026-12-07-v1'

export const EMAIL_COPY = {
  marketing: 'Quero receber novidades e ofertas da SpaceNode por e-mail.',
  detail: 'Lançamentos, dicas de uso e ofertas. Todo e-mail desse tipo traz um link para sair da lista.',
} as const

/** De onde a escolha pode vir pelo navegador. O descadastro por link
 * ('unsubscribe_link') só o servidor grava, a partir do token. */
export const EMAIL_CLIENT_SOURCES = ['signup', 'account', 'dashboard'] as const
export type EmailClientSource = (typeof EMAIL_CLIENT_SOURCES)[number]
export type EmailSource = EmailClientSource | 'unsubscribe_link'

export interface EmailPreference {
  marketing_opt_in: boolean
  updated_at: string
}

export interface EmailPreferenceInput {
  marketing_opt_in: boolean
  notice_version: string
  source: EmailClientSource
}

/** Só as três chaves conhecidas, com os tipos certos e o texto vigente.
 * Identidade, datas e origem de descadastro nunca vêm do navegador. */
export function parseEmailPreferenceInput(value: unknown): EmailPreferenceInput | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const input = value as Record<string, unknown>
  const keys = ['marketing_opt_in', 'notice_version', 'source']
  if (Object.keys(input).length !== keys.length || Object.keys(input).some(key => !keys.includes(key))) return null
  if (typeof input.marketing_opt_in !== 'boolean') return null
  if (input.notice_version !== EMAIL_NOTICE_VERSION) return null
  if (!EMAIL_CLIENT_SOURCES.includes(input.source as EmailClientSource)) return null
  return {
    marketing_opt_in: input.marketing_opt_in,
    notice_version: EMAIL_NOTICE_VERSION,
    source: input.source as EmailClientSource,
  }
}

/** Pode receber novidades e ofertas por e-mail? Sem escolha registrada, não. */
export function canReceiveMarketingEmail(pref: Pick<EmailPreference, 'marketing_opt_in'> | null | undefined): boolean {
  return pref?.marketing_opt_in === true
}
