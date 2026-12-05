'use client'

// Rascunho do Renderizar guardado neste navegador (IndexedDB, até 7 dias): aviso com
// traço azul, como os avisos da página de planos, e uma ação para voltar a ele.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { readRenderDraft, type RenderDraft } from '@/lib/onboarding/render-draft'
import { track } from '@/lib/analytics/client'
import styles from '../Dashboard.module.css'

export default function DraftNotice({ userId, className = '' }: { userId: string; className?: string }) {
  const [draft, setDraft] = useState<RenderDraft | null>(null)
  const [preview, setPreview] = useState('')

  useEffect(() => {
    let alive = true
    const refresh = () => { void readRenderDraft(userId).then(value => { if (alive) setDraft(value) }).catch(() => {}) }
    refresh()
    window.addEventListener('focus', refresh)
    return () => { alive = false; window.removeEventListener('focus', refresh) }
  }, [userId])

  useEffect(() => {
    if (!draft) return
    const url = URL.createObjectURL(draft.image)
    const raf = requestAnimationFrame(() => setPreview(url))
    return () => { cancelAnimationFrame(raf); URL.revokeObjectURL(url) }
  }, [draft])

  if (!draft) return null
  return (
    <section className={`${styles.draft} ${className}`} aria-label="Rascunho guardado">
      {/* Blob local: o navegador lê a prévia sem mandar a imagem a nenhum servidor. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {preview ? <img src={preview} alt="Referência do seu rascunho" className={styles.draftThumb} /> : <span className={styles.draftThumb} />}
      <div className={styles.draftText}>
        <p className={styles.eyebrow}>Rascunho guardado</p>
        <p>
          <strong>Seu projeto está esperando.</strong>{' '}
          <span>{draft.filename} · imagem e configuração ficam neste navegador por até 7 dias, sem gastar nodes.</span>
        </p>
      </div>
      <Link
        className={styles.ctaSmall}
        href="/app/generate?resume=1#guia"
        onClick={() => track('cta_clicked', { cta: 'onboarding_draft_dashboard' })}
      >
        Continuar <span aria-hidden="true">→</span>
      </Link>
    </section>
  )
}
