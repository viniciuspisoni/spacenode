'use client'

// Cartões da grade do Histórico — um por tipo de geração, no mesmo desenho:
// imagem limpa (selos discretos sobre a foto), legenda embaixo em duas linhas
// e a data com hora à direita. Ações aparecem no hover e nunca saem do site:
// "Ver" abre o painel de detalhes; "Baixar" passa pelo proxy /api/download.

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { authorInitials } from '@/lib/history/generation-detail'
import { renderCardLabels, type RenderCardLabels } from '@/lib/history/card-labels'
import { downloadHref } from '@/lib/history/download'
import type { Blocos3DItem, EditItem, FinalizeExportItem, RenderItem, VistaItem } from '@/lib/history/list-types'
import { BLOCOS3D_ENGINES } from '@/lib/blocos3d/config'
import { isModuleEnabled } from '@/lib/nav/modules-config'
import { isInternalRenderRow } from '@/lib/orion/config'
import s from './history.module.css'

export interface AuthorInfo {
  name: string | null
  email: string | null
}

// ── Imagem ─────────────────────────────────────────────────────────────────────
//
// lazy + async: com centenas de cartões a grade não baixa o que está fora da
// tela. Quem chama passa key={src}: URL renovada = imagem nova, estado zerado.

function Media({ src, alt, onBroken }: { src: string | null | undefined; alt: string; onBroken: () => void }) {
  const [state, setState] = useState<'loading' | 'ok' | 'broken'>('loading')
  if (!src) return <div className={s.mediaFallback}>Sem prévia</div>
  if (state === 'broken') {
    return (
      <div className={s.mediaFallback}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 16l5-5 4 4 3-3 6 6" /><path d="M3 3l18 18" />
        </svg>
        Prévia indisponível agora
      </div>
    )
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- URL assinada do Storage; next/image reotimizaria um arquivo privado
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      draggable={false}
      data-loaded={state === 'ok'}
      // A imagem pode terminar (ou falhar) antes da hidratação, e aí o React
      // não vê o evento. O ref confere o estado real na montagem.
      ref={el => {
        if (!el || state !== 'loading' || !el.complete) return
        if (el.naturalWidth > 0) setState('ok')
        else { setState('broken'); onBroken() }
      }}
      onLoad={() => setState('ok')}
      onError={() => { setState('broken'); onBroken() }}
    />
  )
}

function AuthorBadge({ author }: { author: AuthorInfo | null }) {
  const name = author?.name || author?.email || null
  return (
    <span className={s.author} title={name ? `Gerado por ${name}` : 'Autor não registrado'}>
      {name ? authorInitials({ name: author!.name, email: author!.email }) : '—'}
    </span>
  )
}

function DownloadIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3" />
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <polyline points="20 6 9 17 4 12" />
    </svg>
  )
}

function Caption({ title, sub, date, nodes }: { title: string; sub?: string | null; date: string; nodes?: number | null }) {
  return (
    <div className={s.caption}>
      <div>
        <span className={s.captionTitle}>{title}</span>
        {sub ? <span className={s.captionSub}>{sub}</span> : null}
      </div>
      <div className={s.captionSide}>
        <div>{date}</div>
        {nodes ? <div>{nodes} {nodes === 1 ? 'node' : 'nodes'}</div> : null}
      </div>
    </div>
  )
}

const onKeyOpen = (fn: () => void) => (e: React.KeyboardEvent) => {
  if (e.target !== e.currentTarget) return
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn() }
}

const stop = (e: React.SyntheticEvent) => e.stopPropagation()

// ── Render (Renderizar, Ampliar, Animar) ───────────────────────────────────────

function renderModuleLabel(L: RenderCardLabels): string {
  if (L.module === 'render3') return 'Renderizar 3.0'
  if (L.module === 'plan3') return 'Planta Humanizada 3.0'
  if (L.module === 'upscale') return L.engine === 'Ampliar 3.0' ? 'Ampliar 3.0' : 'Ampliar'
  if (L.module === 'video') return L.engine === 'Animar 3.0' ? 'Animar 3.0' : 'Animar'
  return 'Renderizar'
}

/** Link de download do arquivo final de um render (o master, não o preview). */
export function renderDownload(r: RenderItem): string | null {
  const L = renderCardLabels(r)
  return downloadHref(r.output_url, renderModuleLabel(L), r.id, L.module === 'video')
}

const PENDING_STATUSES = new Set(['pending', 'queued', 'processing', 'running'])
const FAILED_STATUSES = new Set(['failed', 'error', 'canceled', 'cancelled'])

export function RenderCard({
  r, author, date, selectMode, selected, manageable,
  onToggle, onStartSelect, onOpen, onBroken,
}: {
  r: RenderItem
  /** null = não mostra autoria (histórico pessoal). */
  author: AuthorInfo | null | undefined
  date: string
  selectMode: boolean
  selected: boolean
  /** Render de quem olha — só esses entram na seleção (mover/excluir). */
  manageable: boolean
  onToggle: () => void
  onStartSelect: () => void
  onOpen: () => void
  onBroken: () => void
}) {
  const router = useRouter()
  const [hover, setHover] = useState(false)
  const L = renderCardLabels(r)
  const isVideo = L.module === 'video'
  // Grade usa o derivado WebP; download e detalhe, o master.
  const display = isVideo ? r.input_url : (r.preview_url ?? r.output_url ?? r.input_url)
  const file = r.output_url
  const href = renderDownload(r)
  const pending = PENDING_STATUSES.has(r.status)
  const failed = FAILED_STATUSES.has(r.status) || (!pending && !file)
  const canSpace = isModuleEnabled('spaces') && (L.module === 'render' || L.module === 'render3')
    && !!file && !isInternalRenderRow({ engine: r.engine })

  const click = () => {
    if (selectMode) { if (manageable) onToggle() }
    else onOpen()
  }

  return (
    <div
      className={s.card}
      role="button"
      tabIndex={0}
      aria-pressed={selectMode && manageable ? selected : undefined}
      aria-label={`${L.title}${L.sub ? `, ${L.sub}` : ''}, ${date}`}
      data-selected={selected}
      data-dim={selectMode && !selected}
      onClick={click}
      onKeyDown={onKeyOpen(click)}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <div className={s.media}>
        <Media key={display} src={display} alt={L.title} onBroken={onBroken} />

        {/* "Antes" só no hover: o print original pode ser pesado, e com 60
            cartões na tela baixar todos de saída custava caro. */}
        {hover && !selectMode && !isVideo && file && r.input_url && (
          <div className={s.before} aria-hidden>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={r.input_url} alt="" draggable={false} />
            <span>antes</span>
          </div>
        )}

        {isVideo && !pending && (
          <div className={s.play} aria-hidden>
            <span>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="#fff" style={{ marginLeft: 2 }}><polygon points="5 3 19 12 5 21 5 3" /></svg>
            </span>
          </div>
        )}
        {pending && <div className={s.play} aria-hidden><span><span className={s.spinner} /></span></div>}

        <div className={s.tags}>
          {pending && <span className={s.tag}>Gerando</span>}
          {failed && !pending && <span className={s.tag}>Falhou</span>}
          {!pending && !failed && L.quality && <span className={s.tag}>{L.quality}</span>}
          {!pending && !failed && L.engine && <span className={`${s.tag} ${s.tagLight}`}>{L.engine}</span>}
        </div>

        {author !== null && <AuthorBadge author={author ?? null} />}

        {manageable && (
          <button
            type="button"
            role="checkbox"
            aria-checked={selected}
            aria-label={selected ? 'Desmarcar' : 'Selecionar'}
            className={s.check}
            data-visible={selectMode}
            onClick={e => { e.stopPropagation(); if (selectMode) onToggle(); else onStartSelect() }}
          >
            {selected && <CheckIcon />}
          </button>
        )}

        {!selectMode && (
          <div className={s.hoverBar}>
            {canSpace && (
              <button
                type="button"
                className={s.hoverBtn}
                onClick={e => { e.stopPropagation(); router.push(`/app/spaces/new/from-render?render_id=${r.id}`) }}
              >
                Criar Space
              </button>
            )}
            {href && (
              <a className={s.hoverBtn} href={href} onClick={stop} aria-label={`Baixar ${L.title}`}>
                <DownloadIcon /> Baixar
              </a>
            )}
            <button type="button" className={`${s.hoverBtn} ${s.hoverBtnSolid}`} onClick={e => { e.stopPropagation(); onOpen() }}>
              {isVideo ? 'Assistir' : 'Ver'}
            </button>
          </div>
        )}
      </div>
      <Caption title={L.title} sub={L.sub} date={date} nodes={L.nodes} />
    </div>
  )
}

// ── Edição ─────────────────────────────────────────────────────────────────────

export function EditCard({
  it, author, date, onOpen, onBroken,
}: {
  it: EditItem
  author: AuthorInfo | null | undefined
  date: string
  onOpen: () => void
  onBroken: () => void
}) {
  const src = it.result_image_url ?? it.source_image_url
  const href = downloadHref(it.result_image_url, 'Editar', it.id)
  return (
    <div
      className={s.card}
      role="button"
      tabIndex={0}
      aria-label={`${it.prompt}, ${date}`}
      onClick={onOpen}
      onKeyDown={onKeyOpen(onOpen)}
    >
      <div className={s.media}>
        <Media key={src} src={src} alt={it.prompt} onBroken={onBroken} />
        <div className={s.tags}>
          {it.engine && <span className={`${s.tag} ${s.tagLight}`}>{it.engine}</span>}
        </div>
        {author !== null && <AuthorBadge author={author ?? null} />}
        <div className={s.hoverBar}>
          {href && <a className={s.hoverBtn} href={href} onClick={stop}><DownloadIcon /> Baixar</a>}
          <button type="button" className={`${s.hoverBtn} ${s.hoverBtnSolid}`} onClick={e => { e.stopPropagation(); onOpen() }}>Ver</button>
        </div>
      </div>
      <Caption title={it.prompt} sub={`Qualidade ${it.quality}`} date={date} nodes={it.nodes_cost} />
    </div>
  )
}

// ── Vista (Spaces) ─────────────────────────────────────────────────────────────

export function VistaCard({
  v, author, date, onOpen, onBroken,
}: {
  v: VistaItem
  author: AuthorInfo | null | undefined
  date: string
  onOpen: () => void
  onBroken: () => void
}) {
  const title = v.axis_label ?? 'Vista'
  const href = downloadHref(v.image_url, 'Vista', v.id)
  return (
    <div
      className={s.card}
      role="button"
      tabIndex={0}
      aria-label={`${title}, ${date}`}
      onClick={onOpen}
      onKeyDown={onKeyOpen(onOpen)}
    >
      <div className={s.media}>
        <Media key={v.image_url} src={v.image_url} alt={title} onBroken={onBroken} />
        <div className={s.tags}>
          {v.is_edited && <span className={s.tag}>Editada</span>}
        </div>
        {author !== null && <AuthorBadge author={author ?? null} />}
        <div className={s.hoverBar}>
          {href && <a className={s.hoverBtn} href={href} onClick={stop}><DownloadIcon /> Baixar</a>}
          <button type="button" className={`${s.hoverBtn} ${s.hoverBtnSolid}`} onClick={e => { e.stopPropagation(); onOpen() }}>Ver</button>
        </div>
      </div>
      <Caption title={title} sub={`Qualidade ${v.quality}`} date={date} />
    </div>
  )
}

// ── Finalizar (versão exportada) ───────────────────────────────────────────────

export function FinalizeCard({
  x, date, onBroken,
}: {
  x: FinalizeExportItem
  date: string
  onBroken: () => void
}) {
  const router = useRouter()
  const name = x.project_name ?? 'Projeto do Finalizar'
  const open = () => { if (x.project_id) router.push(`/app/finalizar/${x.project_id}`) }
  // Antes o ícone abria o arquivo numa aba nova (window.open): saía do site.
  const href = downloadHref(x.png_url, `finalizar ${name}`, x.id)
  const size = x.width && x.height ? `${x.width}×${x.height}` : null
  return (
    <div
      className={s.card}
      role={x.project_id ? 'button' : undefined}
      tabIndex={x.project_id ? 0 : undefined}
      aria-label={`${name}, ${date}`}
      style={x.project_id ? undefined : { cursor: 'default' }}
      onClick={open}
      onKeyDown={x.project_id ? onKeyOpen(open) : undefined}
    >
      <div className={s.media}>
        <Media key={x.png_url} src={x.png_url} alt={name} onBroken={onBroken} />
        <div className={s.tags}><span className={s.tag}>{x.format.toUpperCase()}</span></div>
        <div className={s.hoverBar}>
          {href && <a className={s.hoverBtn} href={href} onClick={stop}><DownloadIcon /> Baixar</a>}
          {x.project_id && (
            <button type="button" className={`${s.hoverBtn} ${s.hoverBtnSolid}`} onClick={e => { e.stopPropagation(); open() }}>
              Abrir projeto
            </button>
          )}
        </div>
      </div>
      <Caption title={name} sub={[x.format.toUpperCase(), size].filter(Boolean).join(' · ')} date={date} />
    </div>
  )
}

// ── Blocos 3D ──────────────────────────────────────────────────────────────────
//
// O resultado é modelo, não imagem: o cartão leva ao próprio módulo (?job=),
// onde estão o visualizador e os downloads por formato.

export function BlocoCard({
  it, date, onBroken,
}: {
  it: Blocos3DItem
  date: string
  onBroken: () => void
}) {
  const thumb = it.thumbnailUrl ?? it.inputUrl
  const engine = BLOCOS3D_ENGINES[it.quality]?.label ?? it.quality
  const status = it.status === 'processing' ? 'Gerando…' : it.status === 'failed' ? 'Falhou · nodes devolvidos' : null
  return (
    <Link
      className={s.card}
      href={`/app/blocos-3d?job=${it.id}`}
      aria-label={`Bloco 3D ${engine}, ${date}`}
      data-dim={it.status === 'failed'}
      style={{ color: 'inherit', textDecoration: 'none' }}
    >
      <div className={s.media}>
        <Media key={thumb} src={thumb} alt="Bloco 3D" onBroken={onBroken} />
        {it.status === 'processing' && <div className={s.play} aria-hidden><span><span className={s.spinner} /></span></div>}
        <div className={s.tags}><span className={`${s.tag} ${s.tagLight}`}>3D</span></div>
        <div className={s.hoverBar}>
          <span className={`${s.hoverBtn} ${s.hoverBtnSolid}`}>Abrir</span>
        </div>
      </div>
      <Caption title={engine} sub={status ?? 'Modelo 3D'} date={date} nodes={it.nodesCost} />
    </Link>
  )
}

// ── Esqueleto ──────────────────────────────────────────────────────────────────

export function SkeletonCard() {
  return (
    <div className={`${s.card} ${s.skeleton}`} aria-hidden>
      <div className={s.media} />
      <span className={s.skeletonLine} />
      <span className={s.skeletonLine} />
    </div>
  )
}
