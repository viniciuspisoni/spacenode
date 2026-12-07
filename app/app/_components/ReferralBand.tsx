'use client'

// Faixa de Parcerias no Dashboard: o programa de indicação aparece onde a pessoa
// já está, com o link a um clique (copiar ou WhatsApp). page.tsx decide quem vê
// (lib/referrals/view.ts, showReferralBand); "Agora não" guarda um cookie que o
// servidor lê, para a faixa não piscar na próxima visita.

import { useState } from 'react'
import Link from 'next/link'
import { REFERRAL_BAND_COOKIE, REFERRAL_BAND_SNOOZE_DAYS, displayUrl, ladderSentence, plural } from '@/lib/referrals/view'
import { useReferralShare } from '../parcerias/_components/useReferralShare'
import styles from '../Dashboard.module.css'

export default function ReferralBand({ url, signups, className = '' }: {
  url: string
  /** Contas criadas pelo link desta pessoa. */
  signups: number
  className?: string
}) {
  const [hidden, setHidden] = useState(false)
  const share = useReferralShare(url, 'dashboard')

  function snooze() {
    document.cookie = `${REFERRAL_BAND_COOKIE}=1; path=/; max-age=${REFERRAL_BAND_SNOOZE_DAYS * 86400}; samesite=lax`
    share.onClick('parcerias_dispensar')
    setHidden(true)
  }

  if (hidden) return null
  return (
    <section className={`${styles.refer} ${className}`} aria-labelledby="dash-refer">
      <div className={styles.referHead}>
        <p className={styles.eyebrow} id="dash-refer">Parcerias</p>
        <button type="button" className={styles.referSnooze} onClick={snooze}>Agora não</button>
      </div>
      <div className={styles.referBody}>
        <div className={styles.referText}>
          <h2>
            {signups > 0 ? `Seu link já trouxe ${plural(signups, 'cadastro', 'cadastros')}.` : 'Indique quem projeta com você.'}
          </h2>
          <p>
            Quando alguém assina pelo seu link, você recebe nodes extras a cada pagamento: {ladderSentence()}.
          </p>
        </div>
        <div className={styles.referActions}>
          <button type="button" className={styles.ctaSmall} onClick={share.copyLink}>
            {share.copy === 'ok' ? 'Link copiado' : 'Copiar link'}
          </button>
          <a className={styles.ctaGhost} href={share.whatsapp} target="_blank" rel="noopener noreferrer" onClick={share.onWhatsApp}>
            WhatsApp
          </a>
          <Link href="/app/parcerias" className={styles.linkCta} onClick={() => share.onClick('parcerias_ver')}>
            {signups > 0 ? 'Ver indicações' : 'Como funciona'} <span aria-hidden="true">→</span>
          </Link>
        </div>
      </div>
      <p className={styles.referStatus} role="status" aria-live="polite">
        {share.copy === 'fail' ? `Não deu para copiar. Seu link: ${displayUrl(url)}` : ''}
      </p>
    </section>
  )
}
