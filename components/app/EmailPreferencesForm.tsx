'use client'

// Escolha de novidades e ofertas por e-mail na página Conta. Independe do
// WhatsApp: a escolha de e-mail não exige telefone. Ver lib/email/consent.ts.

import { useState, type FormEvent } from 'react'
import { EMAIL_COPY, EMAIL_NOTICE_VERSION } from '@/lib/email/consent'

export default function EmailPreferencesForm({ email, initial }: { email: string; initial: boolean }) {
  const [optIn, setOptIn] = useState(initial)
  const [savedValue, setSavedValue] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<'idle' | 'saved' | 'error'>('idle')

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setStatus('idle')
    try {
      const response = await fetch('/api/users/me/email-preferences', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ marketing_opt_in: optIn, notice_version: EMAIL_NOTICE_VERSION, source: 'account' }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok || !body.ok) { setStatus('error'); return }
      setSavedValue(optIn)
      setStatus('saved')
    } catch {
      setStatus('error')
    } finally { setSaving(false) }
  }

  return (
    <form onSubmit={save} style={{ display: 'grid', gap: 16 }}>
      <label htmlFor="email-marketing" style={{ display: 'flex', gap: 10, alignItems: 'flex-start', minHeight: 44, fontSize: 14, lineHeight: 1.6 }}>
        <input id="email-marketing" type="checkbox" checked={optIn} disabled={saving}
          onChange={event => { setOptIn(event.target.checked); setStatus('idle') }}
          aria-describedby="email-marketing-help"
          style={{ marginTop: 5, flexShrink: 0, width: 18, height: 18 }} />
        <span>{EMAIL_COPY.marketing}</span>
      </label>
      <p id="email-marketing-help" style={{ margin: 0, fontSize: 13, lineHeight: 1.6, color: 'var(--color-text-secondary)' }}>
        Para {email}. {EMAIL_COPY.detail} Avisos da conta, como pagamentos e segurança, chegam de qualquer forma.
        {' '}<a href="/privacidade" target="_blank" rel="noopener noreferrer" style={{ color: 'inherit', textDecoration: 'underline' }}>Política de Privacidade</a>.
      </p>
      <button type="submit" disabled={saving || optIn === savedValue} className="spn-ghost"
        style={{ minHeight: 44, padding: '10px 18px', fontSize: 14, color: 'var(--color-text-primary)', justifySelf: 'start' }}>
        {saving ? 'Salvando…' : 'Salvar escolha'}
      </button>
      <p role="status" aria-live="polite" style={{ margin: 0, fontSize: 14, minHeight: '1em' }}>
        {status === 'saved' ? (savedValue ? 'Pronto. Você vai receber as novidades por e-mail.' : 'Pronto. Você não vai receber novidades por e-mail.')
          : status === 'error' ? 'Não foi possível salvar. Tente novamente.' : ''}
      </p>
    </form>
  )
}
