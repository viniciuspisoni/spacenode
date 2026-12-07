'use client'

// O link de indicação com as três saídas: copiar, WhatsApp (o canal de quem
// projeta no Brasil) e o compartilhar do sistema, só onde o navegador tem.
// Copia o mesmo link que a tela mostra (NEXT_PUBLIC_APP_URL), nunca a origem
// de um preview.

import { useRef } from 'react'
import styles from '../Parcerias.module.css'
import { useReferralShare } from './useReferralShare'

export default function ShareLink({ url, display }: { url: string; display: string }) {
  const input = useRef<HTMLInputElement>(null)
  const share = useReferralShare(url, 'pagina')

  async function copyLink() {
    if (await share.copyLink()) return
    // Sem permissão de área de transferência: deixa o link selecionado.
    input.current?.focus()
    input.current?.select()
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
          {share.copy === 'ok' ? 'Link copiado' : 'Copiar link'}
        </button>
      </div>
      <div className={styles.shareActions}>
        <a className={styles.ghost} href={share.whatsapp} target="_blank" rel="noopener noreferrer" onClick={share.onWhatsApp}>
          Enviar no WhatsApp
        </a>
        {share.canShare && (
          <button type="button" className={styles.ghost} onClick={share.shareLink}>Compartilhar…</button>
        )}
        <p className={styles.shareStatus} role="status" aria-live="polite">
          {share.copy === 'fail' ? 'Não deu para copiar. O link está selecionado: use Ctrl+C ou ⌘+C.' : share.copy === 'ok' ? 'Pronto para colar.' : ''}
        </p>
      </div>
    </div>
  )
}
