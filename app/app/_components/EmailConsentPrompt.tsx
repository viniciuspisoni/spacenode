'use client'

// Pergunta única no Dashboard: novidades e ofertas por e-mail. Aparece só para
// quem ainda não tem escolha registrada (contas criadas antes do consentimento
// ou cadastro sem o passo de contato) — page.tsx decide. As duas respostas
// gravam a escolha (source 'dashboard'), e a pergunta não volta. Mesmo texto
// versionado do cadastro e da Conta: lib/email/consent.ts.

import { useState } from 'react'
import Link from 'next/link'
import { EMAIL_COPY, EMAIL_NOTICE_VERSION } from '@/lib/email/consent'
import styles from '../Dashboard.module.css'

type State = 'idle' | 'saving' | 'yes' | 'no' | 'error'

export default function EmailConsentPrompt({ email, className = '' }: { email: string; className?: string }) {
  const [state, setState] = useState<State>('idle')

  async function choose(optIn: boolean) {
    if (state === 'saving') return
    setState('saving')
    try {
      const response = await fetch('/api/users/me/email-preferences', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ marketing_opt_in: optIn, notice_version: EMAIL_NOTICE_VERSION, source: 'dashboard' }),
      })
      const body = await response.json().catch(() => ({}))
      setState(response.ok && body.ok ? (optIn ? 'yes' : 'no') : 'error')
    } catch {
      setState('error')
    }
  }

  const done = state === 'yes' || state === 'no'
  return (
    <section className={`${styles.refer} ${className}`} aria-labelledby="dash-email">
      <div className={styles.referHead}>
        <p className={styles.eyebrow} id="dash-email">Novidades por e-mail</p>
      </div>
      <div className={styles.referBody}>
        <div className={styles.referText}>
          <h2>
            {state === 'yes' ? 'Combinado. As novidades vão para o seu e-mail.'
              : state === 'no' ? 'Tudo bem. Nada de novidades por e-mail.'
              : 'Quer receber novidades e ofertas da SpaceNode por e-mail?'}
          </h2>
          <p>
            {done
              ? <>Você muda isso quando quiser em <Link href="/app/conta">Conta</Link>. Avisos da conta, como pagamentos e segurança, chegam de qualquer forma.</>
              : <>Para {email}. {EMAIL_COPY.detail}</>}
          </p>
        </div>
        {!done && (
          <div className={styles.referActions}>
            <button type="button" className={styles.ctaSmall} disabled={state === 'saving'} onClick={() => choose(true)}>
              Quero receber
            </button>
            <button type="button" className={styles.ctaGhost} disabled={state === 'saving'} onClick={() => choose(false)}>
              Não, obrigado
            </button>
          </div>
        )}
      </div>
      <p className={styles.referStatus} role="status" aria-live="polite">
        {state === 'error' ? 'Não foi possível salvar. Tente novamente.' : ''}
      </p>
    </section>
  )
}
