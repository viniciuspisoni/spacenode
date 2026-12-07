'use client'

// Fila de revisão do gestor: o que a equipe enviou, do pedido mais antigo para o
// mais novo. Aprovar é um clique; pedir ajuste exige dizer o quê (o membro
// recebe o comentário por email e na tela dele). A imagem abre os detalhes da
// geração, os mesmos do Histórico.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { GenerationDetailDrawer } from '@/components/history/GenerationDetailDrawer'
import type { ReviewWithImage } from '@/lib/equipe/types'
import { REVIEW_NOTE_MAX } from '@/lib/equipe/reviews'
import styles from '../Equipe.module.css'
import { relTime } from './format'

export default function ReviewQueue({ reviews: initial, names }: {
  reviews: ReviewWithImage[]
  names: Record<string, string>
}) {
  const router = useRouter()
  const [reviews, setReviews] = useState(initial)
  const [open, setOpen] = useState<ReviewWithImage | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<{ id: string; msg: string } | null>(null)

  async function decide(r: ReviewWithImage, action: 'approve' | 'request_changes') {
    setBusy(r.id); setError(null)
    try {
      const res = await fetch(`/api/workspaces/reviews/${r.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, note: action === 'request_changes' ? note : undefined }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok && res.status !== 409) { setError({ id: r.id, msg: json.error ?? 'Não foi possível salvar.' }); return }
      setReviews(list => list.filter(x => x.id !== r.id))
      setAsking(null); setNote('')
      router.refresh()
    } finally {
      setBusy(null)
    }
  }

  if (reviews.length === 0) {
    return (
      <div className={styles.empty}>
        <p>Nada esperando revisão.</p>
        <p>Quem faz a imagem envia pelo Histórico: abre os detalhes e usa “Enviar para revisão”. Você recebe um email quando chegar.</p>
      </div>
    )
  }

  return (
    <>
      <ul className={styles.queue}>
        {reviews.map(r => {
          const img = r.image
          const author = names[r.authorId] ?? 'Ex-membro'
          return (
            <li key={r.id} className={styles.qCard}>
              <div className={styles.media}>
                {img?.thumbUrl ? (
                  <button type="button" className={styles.mediaBtn} onClick={() => setOpen(r)} aria-label={`Ver detalhes da imagem de ${author}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={img.thumbUrl} alt="" loading="lazy" decoding="async" />
                  </button>
                ) : (
                  <div className={styles.mediaEmpty}>Imagem indisponível</div>
                )}
                {img?.isVideo && <span className={styles.play} aria-hidden="true" />}
              </div>
              <div className={styles.qMeta}>
                <span><b>{author}</b>{img ? ` · ${img.title}` : ''}</span>
                <small>{relTime(r.createdAt)}</small>
              </div>
              {r.requestNote && <p className={styles.quote}>{r.requestNote}</p>}

              {asking === r.id ? (
                <div style={{ display: 'grid', gap: 10 }}>
                  <label className={styles.field}>
                    O que precisa mudar
                    <textarea
                      className={styles.textarea}
                      value={note}
                      maxLength={REVIEW_NOTE_MAX}
                      onChange={e => setNote(e.target.value)}
                      placeholder="Ex.: a luz está fria demais; deixe o piso mais claro."
                      autoFocus
                    />
                  </label>
                  <div className={styles.qActions}>
                    <button type="button" className={styles.ctaSmall} disabled={busy === r.id || !note.trim()} onClick={() => decide(r, 'request_changes')}>
                      {busy === r.id ? 'Enviando…' : 'Pedir ajuste'}
                    </button>
                    <button type="button" className={styles.ghost} onClick={() => { setAsking(null); setNote('') }}>Cancelar</button>
                  </div>
                </div>
              ) : (
                <div className={styles.qActions}>
                  <button type="button" className={styles.ctaSmall} disabled={busy === r.id} onClick={() => decide(r, 'approve')}>
                    {busy === r.id ? 'Salvando…' : 'Aprovar'}
                  </button>
                  <button type="button" className={styles.ghost} disabled={busy === r.id} onClick={() => { setAsking(r.id); setNote('') }}>
                    Pedir ajuste
                  </button>
                </div>
              )}
              {error?.id === r.id && <p className={styles.error} role="alert">{error.msg}</p>}
            </li>
          )
        })}
      </ul>
      {open && open.image && (
        <GenerationDetailDrawer kind={open.image.kind} id={open.image.id} onClose={() => setOpen(null)} />
      )}
    </>
  )
}
