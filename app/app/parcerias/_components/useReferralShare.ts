'use client'

// Copiar, WhatsApp e o compartilhar do sistema para o link de indicação. Usado
// na página Parcerias e na faixa do Dashboard; `source` separa os dois na
// medição (cta_clicked, o evento de clique que o funil já tem).

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { track } from '@/lib/analytics/client'
import { shareMessage, whatsappHref } from '@/lib/referrals/view'

const noop = () => () => {}
const canNativeShare = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function'

export type CopyState = 'idle' | 'ok' | 'fail'

export function useReferralShare(url: string, source: 'pagina' | 'dashboard') {
  const [copy, setCopy] = useState<CopyState>('idle')
  const timer = useRef<number | null>(null)
  const canShare = useSyncExternalStore(noop, canNativeShare, () => false)

  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current) }, [])

  /** true quando copiou; false quando o navegador recusou a área de transferência. */
  async function copyLink(): Promise<boolean> {
    if (timer.current) window.clearTimeout(timer.current)
    try {
      await navigator.clipboard.writeText(url)
      setCopy('ok')
      timer.current = window.setTimeout(() => setCopy('idle'), 2500)
      track('cta_clicked', { cta: 'parcerias_copiar', source })
      return true
    } catch {
      setCopy('fail')
      return false
    }
  }

  async function shareLink() {
    try {
      await navigator.share({ title: 'SpaceNode', text: shareMessage(url), url })
      track('cta_clicked', { cta: 'parcerias_compartilhar', source })
    } catch {
      // Cancelado pela pessoa ou recusado pelo navegador: nada a fazer.
    }
  }

  return {
    copy,
    canShare,
    copyLink,
    shareLink,
    whatsapp: whatsappHref(url),
    onWhatsApp: () => track('cta_clicked', { cta: 'parcerias_whatsapp', source }),
    onClick: (cta: string) => track('cta_clicked', { cta, source }),
  }
}
