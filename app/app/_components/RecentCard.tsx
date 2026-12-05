'use client'

// Card de "Recentes" do dashboard, no formato da galeria da LP do 3.0: a imagem e,
// embaixo, nome e data. Client component porque a imagem abre o painel de detalhes
// da geração, o mesmo do Histórico — antes o botão "Abrir" levava pra URL crua do
// CDN em nova aba, fora do site.

import { useState } from 'react'
import Link from 'next/link'
import { getRenderTitle } from '@/lib/render-display'
import { GenerationDetailDrawer } from '@/components/history/GenerationDetailDrawer'
import styles from '../Dashboard.module.css'

export type RecentRender = {
  id: string
  output_url: string | null
  input_url: string | null
  ambient: string
  style: string
  lighting?: string | null
  model?: string | null
  cost_credits?: number | null
  status?: string | null
  created_at: string
}

function renderTool(r: RecentRender): 'Renderizar' | 'Ampliar' | 'Animar' {
  if (r.ambient === 'upscale') return 'Ampliar'
  if (r.ambient === 'video')   return 'Animar'
  return 'Renderizar'
}

function quality(nodes?: number | null): string | null {
  if (nodes === 4)  return 'HD'
  if (nodes === 8)  return '2K'
  if (nodes === 20) return '4K'
  return null
}

function buildFilename(r: RecentRender): string {
  const base = (r.ambient || r.style || 'render')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'render'
  const url = r.output_url ?? ''
  const ext = url.match(/\.(jpe?g|png|webp)(?:\?|$)/i)?.[1]?.toLowerCase() ?? 'jpg'
  return `spacenode-${base}.${ext}`
}

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(iso))
}

export function RecentCard({ render: r }: { render: RecentRender }) {
  const [detailOpen, setDetailOpen] = useState(false)

  const isVideo   = r.ambient === 'video'
  const isUpscale = r.ambient === 'upscale'
  const display   = isVideo ? (r.input_url ?? r.output_url) : (r.output_url ?? r.input_url)
  const tool      = renderTool(r)
  const q         = isUpscale || isVideo ? null : quality(r.cost_credits)
  const reusable  = !isVideo && !isUpscale && !!r.output_url
  const out       = r.output_url ?? ''
  const title     = getRenderTitle(r)

  return (
    <figure className={styles.recent}>
      <div className={styles.recentMedia}>
        <button type="button" className={styles.recentOpen} onClick={() => setDetailOpen(true)} aria-label={`Ver detalhes: ${title}`}>
          {display && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={display} alt="" loading="lazy" decoding="async" />
          )}
        </button>
        {isVideo && (
          <span className={styles.recentPlay} aria-hidden="true">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="white" style={{ marginLeft: 2 }}>
              <polygon points="5 3 19 12 5 21 5 3" />
            </svg>
          </span>
        )}
        {display && (
          <div className={styles.recentActions}>
            {/* Editar faltava aqui, e o buraco era medível: 2.381 renders contra 3
                projetos de pós-produção em dois meses. Não era qualidade da
                ferramenta — era que nada no produto apontava para ela. */}
            {reusable && (
              <Link className={styles.act} href={`/app/editar?source=${encodeURIComponent(out)}&source_type=render&source_id=${r.id}`}>
                Editar
              </Link>
            )}
            {reusable && (
              <Link className={styles.act} href={`/app/upscale?source=${encodeURIComponent(out)}`}>
                Ampliar
              </Link>
            )}
            {reusable && (
              <Link className={styles.act} href={`/app/generate?source=${encodeURIComponent(out)}`}>
                Reutilizar
              </Link>
            )}
            {r.output_url && (
              <a
                className={`${styles.act} ${styles.actIcon}`}
                href={`/api/download?url=${encodeURIComponent(r.output_url)}&filename=${encodeURIComponent(buildFilename(r))}`}
                title="Baixar"
                aria-label={`Baixar ${title}`}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3" />
                </svg>
              </a>
            )}
          </div>
        )}
      </div>
      <figcaption>
        <span>{title}</span>
        <small>{tool}{q ? ` · ${q}` : ''} · {formatDate(r.created_at)}</small>
      </figcaption>

      {detailOpen && (
        <GenerationDetailDrawer
          kind="render"
          id={r.id}
          onClose={() => setDetailOpen(false)}
        />
      )}
    </figure>
  )
}
