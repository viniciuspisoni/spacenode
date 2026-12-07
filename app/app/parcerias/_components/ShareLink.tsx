'use client'

// O link de indicação com as três saídas: copiar, WhatsApp (o canal de quem
// projeta no Brasil) e o compartilhar do sistema, só onde o navegador tem.
// Copia o mesmo link que a tela mostra (NEXT_PUBLIC_APP_URL), nunca a origem
// de um preview.

import { useRef, useState, useSyncExternalStore } from 'react'
import { shareMessage, whatsappHref } from '@/lib/referrals/view'
import styles from '../Parcerias.module.css'

const noop = () => () => {}
const canNativeShare = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function'

export default function ShareLink({ url, display }: { url: string; display: string }) {
  const [copy, setCopy] = useState<'idle' | 'ok' | 'fail'>('idle')
  const timer = useRef<number | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const canShare = useSyncExternalStore(noop, canNativeShare, () => false)

  async function copyLink() {
    if (timer.current) window.clearTimeout(timer.current)
    try {
      await navigator.clipboard.writeText(url)
      setCopy('ok')
      timer.current = window.setTimeout(() => setCopy('idle'), 2500)
    } catch {
      // Sem permissão de área de transferência: deixa o link selecionado.
      input.current?.focus()
      input.current?.select()
      setCopy('fail')
    }
  }

  async function shareLink() {
    try {
      await navigator.share({ title: 'SpaceNode', text: shareMessage(url), url })
    } catch {
      // Cancelado pela pessoa ou recusado pelo navegador: nada a fazer.
    }
  }

  return (
    <div className={styles.share}>
      <label className={styles.eyebrow} htmlFor="pc-link">Seu link</label>
      <div className={styles.linkRow}>
        <input
          id="pc-link"
          ref={input}
          className={styles.linkInput}
          value={display}
          readOnly
          spellCheck={false}
          onFocus={e => e.currentTarget.select()}
        />
        <button type="button" className={styles.cta} onClick={copyLink}>
          {copy === 'ok' ? 'Link copiado' : 'Copiar link'}
        </button>
      </div>
      <div className={styles.shareActions}>
        <a className={styles.ghost} href={whatsappHref(url)} target="_blank" rel="noopener noreferrer">
          Enviar no WhatsApp
        </a>
        {canShare && (
          <button type="button" className={styles.ghost} onClick={shareLink}>Compartilhar…</button>
        )}
        <p className={styles.shareStatus} role="status" aria-live="polite">
          {copy === 'fail' ? 'Não deu para copiar. O link está selecionado: use Ctrl+C ou ⌘+C.' : copy === 'ok' ? 'Pronto para colar.' : ''}
        </p>
      </div>
    </div>
  )
}
