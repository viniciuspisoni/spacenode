// Leitura e gravação da escolha de e-mail (só servidor). Regras em
// lib/email/consent.ts; tabela em 20261207120000_email_marketing_consent.sql.
//
// Leitura resiliente: tabela ausente (código publicado antes da migration) ou
// erro de consulta = indisponível, e as telas escondem a escolha.

import type { SupabaseClient } from '@supabase/supabase-js'
import { EMAIL_NOTICE_VERSION, type EmailPreference, type EmailSource } from './consent'

export async function readEmailPreference(
  db: SupabaseClient,
  userId: string,
): Promise<{ pref: EmailPreference | null; unavailable: boolean }> {
  const { data, error } = await db.from('email_preferences')
    .select('marketing_opt_in, updated_at')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) return { pref: null, unavailable: true }
  return { pref: (data as EmailPreference | null) ?? null, unavailable: false }
}

/** Grava a escolha da própria conta. O trigger data e registra no histórico. */
export async function saveEmailPreference(
  admin: SupabaseClient,
  userId: string,
  choice: { optIn: boolean; source: EmailSource; noticeVersion?: string },
): Promise<boolean> {
  const { error } = await admin.from('email_preferences').upsert({
    user_id: userId,
    marketing_opt_in: choice.optIn,
    notice_version: choice.noticeVersion ?? EMAIL_NOTICE_VERSION,
    source: choice.source,
  }, { onConflict: 'user_id' })
  if (!error) return true
  // Conta já excluída (chave estrangeira): sair da lista já está garantido,
  // não há para quem enviar. Para o link de descadastro isso é sucesso.
  if (error.code === '23503' && !choice.optIn) return true
  console.error('[email-preferences] gravação falhou:', error.message)
  return false
}
