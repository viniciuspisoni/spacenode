'use client'

// O que a pessoa enviou para revisão e o que voltou: aguardando, aprovada ou
// ajuste pedido (com o comentário de quem revisou). A imagem abre os detalhes.

import { useState } from 'react'
import { GenerationDetailDrawer } from '@/components/history/GenerationDetailDrawer'
import { REVIEW_STATUS_LABEL } from '@/lib/equipe/reviews'
import type { ReviewWithImage } from '@/lib/equipe/types'
import styles from '../Equipe.module.css'
import { relTime } from './format'

export default function MyReviews({ reviews, names }: {
  reviews: ReviewWithImage[]
  names: Record<string, string>
}) {
  const [open, setOpen] = useState<ReviewWithImage | null>(null)

  if (reviews.length === 0) {
    return (
      <div className={styles.empty}>
        <p>Você ainda não enviou nada para revisão.</p>
        <p>No Histórico, abra a imagem e use “Enviar para revisão”. Quem revisa recebe um aviso, e a resposta aparece aqui.</p>
      </div>
    )
  }

  return (
    <>
      <ul className={styles.mine}>
        {reviews.map(r => {
          const statusClass = r.status === 'approved' ? styles.statusApproved
            : r.status === 'changes_requested' ? styles.statusChanges : ''
          const reviewer = r.reviewerId ? names[r.reviewerId] ?? 'A equipe' : null
          return (
            <li key={r.id} className={styles.mineRow}>
              {r.image?.thumbUrl ? (
                <button type="button" className={styles.mediaBtn} onClick={() => setOpen(r)} aria-label="Ver detalhes da imagem">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img className={styles.mineThumb} src={r.image.thumbUrl} alt="" loading="lazy" />
                </button>
              ) : <span className={styles.mineThumb} />}
              <div className={styles.mineText}>
                <strong>{r.image?.title ?? 'Imagem'}</strong>
                <span className={styles.muted} style={{ fontSize: 13 }}>
                  Enviada {relTime(r.createdAt)}{r.decidedAt && reviewer ? ` · ${reviewer} respondeu ${relTime(r.decidedAt)}` : ''}
                </span>
                {r.reviewNote && <p className={styles.quote}>{r.reviewNote}</p>}
              </div>
              <span className={`${styles.status} ${statusClass}`}>{REVIEW_STATUS_LABEL[r.status]}</span>
            </li>
          )
        })}
      </ul>
      {open?.image && (
        <GenerationDetailDrawer kind={open.image.kind} id={open.image.id} onClose={() => setOpen(null)} />
      )}
    </>
  )
}
