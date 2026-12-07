'use client'

// Mural da equipe (dono e admins): tudo o que o escritório gerou, do mais novo
// para o mais antigo, com filtro por pessoa, período e ferramenta. A imagem abre
// os detalhes da geração; no hover, "Aprovar" aprova direto, sem pedido.

import { useState } from 'react'
import { GenerationDetailDrawer } from '@/components/history/GenerationDetailDrawer'
import { TEAM_TOOLS, TEAM_TOOL_LABELS, type TeamTool } from '@/lib/equipe/tools'
import { FEED_PERIODS, FEED_PERIOD_LABELS, type FeedPeriod } from '@/lib/equipe/usage'
import type { TeamGeneration } from '@/lib/equipe/types'
import styles from '../Equipe.module.css'
import { firstName, relTime } from './format'

type Page = { items: TeamGeneration[]; nextCursor: string | null }
type Filters = { person: string | null; period: FeedPeriod; tool: TeamTool | null }

export default function TeamFeed({ initial, people, initialPerson, tools = TEAM_TOOLS.filter(t => t !== 'spaces') }: {
  initial: Page
  people: { userId: string; name: string }[]
  initialPerson?: string | null
  tools?: readonly TeamTool[]
}) {
  const [filters, setFilters] = useState<Filters>({ person: initialPerson ?? null, period: 'tudo', tool: null })
  const { person, period, tool } = filters
  const [items, setItems] = useState(initial.items)
  const [cursor, setCursor] = useState(initial.nextCursor)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<TeamGeneration | null>(null)
  const [approving, setApproving] = useState<string | null>(null)
  const names = new Map(people.map(p => [p.userId, p.name]))

  // A primeira página vem do servidor; filtro novo recarrega do começo.
  async function load(after: string | null, f: Filters = filters) {
    setLoading(true); setError(null)
    const qs = new URLSearchParams({ periodo: f.period })
    if (f.person) qs.set('pessoa', f.person)
    if (f.tool) qs.set('ferramenta', f.tool)
    if (after) qs.set('cursor', after)
    try {
      const res = await fetch(`/api/workspaces/feed?${qs}`)
      const json = await res.json().catch(() => null)
      if (!res.ok || !json) throw new Error(json?.error ?? 'Não foi possível carregar o mural.')
      setItems(prev => after ? [...prev, ...json.items] : json.items)
      setCursor(json.nextCursor)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível carregar o mural.')
    } finally {
      setLoading(false)
    }
  }

  function change(next: Partial<Filters>) {
    const f = { ...filters, ...next }
    setFilters(f)
    void load(null, f)
  }

  async function approve(g: TeamGeneration) {
    setApproving(`${g.kind}:${g.id}`)
    try {
      const res = await fetch('/api/workspaces/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: g.kind, id: g.id, decision: 'approve' }),
      })
      if (res.ok) setItems(list => list.map(x => (x.kind === g.kind && x.id === g.id ? { ...x, reviewStatus: 'approved' } : x)))
      else setError((await res.json().catch(() => ({}))).error ?? 'Não foi possível aprovar.')
    } finally {
      setApproving(null)
    }
  }

  return (
    <>
      <div className={styles.filters}>
        {people.length > 1 && (
          <div className={styles.filterRow} role="group" aria-label="Pessoa">
            <span className={styles.filterLabel}>Pessoa</span>
            <button type="button" className={styles.chip} aria-pressed={!person} onClick={() => change({ person: null })}>Todos</button>
            {people.map(p => (
              <button key={p.userId} type="button" className={styles.chip} aria-pressed={person === p.userId} onClick={() => change({ person: p.userId })}>
                {firstName(p.name)}
              </button>
            ))}
          </div>
        )}
        <div className={styles.filterRow} role="group" aria-label="Período">
          <span className={styles.filterLabel}>Período</span>
          {FEED_PERIODS.map(p => (
            <button key={p} type="button" className={styles.chip} aria-pressed={period === p} onClick={() => change({ period: p })}>
              {FEED_PERIOD_LABELS[p]}
            </button>
          ))}
        </div>
        <div className={styles.filterRow} role="group" aria-label="Ferramenta">
          <span className={styles.filterLabel}>Ferramenta</span>
          <button type="button" className={styles.chip} aria-pressed={!tool} onClick={() => change({ tool: null })}>Todas</button>
          {tools.map(t => (
            <button key={t} type="button" className={styles.chip} aria-pressed={tool === t} onClick={() => change({ tool: t })}>
              {TEAM_TOOL_LABELS[t]}
            </button>
          ))}
        </div>
      </div>

      {items.length === 0 && !loading ? (
        <div className={styles.empty}>
          <p>Nada por aqui com esses filtros.</p>
          <p>Troque a pessoa, o período ou a ferramenta.</p>
        </div>
      ) : (
        <ul className={styles.grid} aria-busy={loading}>
          {items.map(g => {
            const key = `${g.kind}:${g.id}`
            const approved = g.reviewStatus === 'approved'
            const author = names.get(g.userId) ?? 'Ex-membro'
            return (
              <li key={key}>
                <figure className={styles.card}>
                  <div className={styles.media}>
                    {g.thumbUrl ? (
                      <button type="button" className={styles.mediaBtn} onClick={() => setOpen(g)} aria-label={`Ver detalhes: ${g.title}, de ${author}`}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={g.thumbUrl} alt="" loading="lazy" decoding="async" />
                      </button>
                    ) : (
                      <div className={styles.mediaEmpty}>Sem imagem</div>
                    )}
                    {g.isVideo && <span className={styles.play} aria-hidden="true" />}
                    {approved && <span className={`${styles.badge} ${styles.badgeOk}`}>Aprovada</span>}
                    {!approved && (
                      <div className={styles.cardActions}>
                        <button type="button" className={styles.act} disabled={approving === key} onClick={() => approve(g)}>
                          {approving === key ? 'Aprovando…' : 'Aprovar'}
                        </button>
                      </div>
                    )}
                  </div>
                  <figcaption>
                    <span>{g.title}</span>
                    <small>{firstName(author)} · {TEAM_TOOL_LABELS[g.tool]} · {relTime(g.createdAt)}</small>
                  </figcaption>
                </figure>
              </li>
            )
          })}
        </ul>
      )}

      {error && <p className={styles.error} role="alert">{error}</p>}
      {cursor && (
        <div className={styles.more}>
          <button type="button" className={styles.linkCta} disabled={loading} onClick={() => load(cursor)}>
            {loading ? 'Carregando…' : 'Carregar mais'}
          </button>
        </div>
      )}

      {open && <GenerationDetailDrawer kind={open.kind} id={open.id} onClose={() => setOpen(null)} />}
    </>
  )
}
