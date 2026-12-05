'use client'

// Listagem paginada de uma aba do Histórico, filtrada NO SERVIDOR
// (/api/history/list). A tela só desenha o que chega; quem filtra, ordena e
// conta é o banco — ver lib/history/filters.ts para o porquê.
//
// Três cuidados que custaram caro antes:
//  • Corrida de filtros: cada pedido carrega a chave (aba + filtros + recarga)
//    de quando saiu; resposta de uma chave velha é descartada e o fetch velho
//    é abortado.
//  • URL assinada expira em 1 h (lib/storage/signed.ts). Quem deixava a aba
//    aberta e rolava até as imagens antigas via cartão cinza e download com
//    erro. Agora as URLs são renovadas antes de vencer, mantendo a quantidade
//    já carregada (a rolagem não volta ao topo).
//  • Primeira página vem pronta do servidor (SSR); o hook só busca quando a
//    chave muda.

import { useEffect, useRef, useState } from 'react'
import type { HistoryTab } from '@/lib/history/filters'
import type { HistoryItemByTab, HistoryListResponse } from '@/lib/history/list-types'

/** Renova as URLs assinadas quando a página carregada passa desta idade. */
export const URL_REFRESH_AFTER_MS = 45 * 60 * 1000
const REFRESH_PAGE = 120          // HISTORY_MAX_PAGE_SIZE
const REFRESH_MAX_PAGES = 12      // teto de 1.440 itens por renovação

interface PageState<T> {
  reqId: string
  tab: HistoryTab
  items: T[]
  nextCursor: string | null
  total: number | null
  fetchedAt: number
  error: string | null
}

export interface HistoryList<T> {
  items: T[]
  /** Itens desta aba (mesmo que de outro filtro, enquanto o novo carrega). */
  hasItems: boolean
  /** Primeira página do recorte atual ainda a caminho. */
  loading: boolean
  total: number | null
  hasMore: boolean
  loadingMore: boolean
  error: string | null
  moreError: string | null
  loadMore: () => void
  reload: () => void
  /** Uma imagem não abriu: se as URLs estão velhas, renova. */
  reportBrokenMedia: () => void
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback
}

async function fetchPage<T>(
  tab: HistoryTab, query: string, teamView: boolean,
  opts: { cursor?: string | null; total?: boolean; limit?: number; signal?: AbortSignal },
): Promise<HistoryListResponse<T>> {
  const p = new URLSearchParams(query)
  p.set('tab', tab)
  if (opts.cursor) p.set('cursor', opts.cursor)
  if (opts.total) p.set('total', '1')
  if (opts.limit) p.set('limit', String(opts.limit))
  if (teamView) p.set('scope', 'office')
  const res = await fetch(`/api/history/list?${p}`, { signal: opts.signal, cache: 'no-store' })
  if (!res.ok) {
    const body = await res.json().catch(() => null) as { error?: string } | null
    throw new Error(body?.error || 'Não deu para carregar o histórico. Tente de novo.')
  }
  return await res.json() as HistoryListResponse<T>
}

function dedupe<T extends { id: string }>(rows: T[]): T[] {
  const seen = new Set<string>()
  return rows.filter(r => (seen.has(r.id) ? false : (seen.add(r.id), true)))
}

export function useHistoryList<K extends HistoryTab>({
  tab, query, teamView, initial,
}: {
  tab: K
  /** Filtros em query string (filtersToParams), sem aba nem cursor. */
  query: string
  teamView: boolean
  /** Primeira página vinda do servidor, para a aba e os filtros iniciais. */
  initial: { tab: HistoryTab; query: string; page: HistoryListResponse<HistoryItemByTab[K]> } | null
}): HistoryList<HistoryItemByTab[K]> {
  type T = HistoryItemByTab[K]

  const [nonce, setNonce] = useState(0)
  const reqId = `${tab}?${query}#${nonce}`

  const [page, setPage] = useState<PageState<T> | null>(() => initial
    ? {
        reqId: `${initial.tab}?${initial.query}#0`,
        tab: initial.tab,
        items: initial.page.items,
        nextCursor: initial.page.nextCursor,
        total: initial.page.total,
        fetchedAt: Date.now(),
        error: null,
      }
    : null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState<string | null>(null)
  // Travas de clique duplo / observer disparando duas vezes. Só mudam dentro de
  // handlers e callbacks — nunca no render.
  const moreInFlight = useRef(false)
  const refreshInFlight = useRef(false)

  const loadedReq = page?.reqId ?? null

  // ── Primeira página do recorte ───────────────────────────────────────────────
  useEffect(() => {
    if (loadedReq === reqId) return
    const ctrl = new AbortController()
    fetchPage<T>(tab, query, teamView, { total: true, signal: ctrl.signal }).then(
      r => {
        setPage({ reqId, tab, items: r.items, nextCursor: r.nextCursor, total: r.total, fetchedAt: Date.now(), error: null })
        setMoreError(null)
      },
      err => {
        if (ctrl.signal.aborted) return
        setPage(prev => ({
          reqId, tab,
          // Mesma aba: mantém o que já estava na tela por baixo do aviso.
          items: prev && prev.tab === tab ? prev.items : [],
          nextCursor: null,
          total: prev && prev.tab === tab ? prev.total : null,
          fetchedAt: Date.now(),
          error: errorMessage(err, 'Não deu para carregar o histórico. Tente de novo.'),
        }))
      },
    )
    return () => ctrl.abort()
  }, [reqId, loadedReq, tab, query, teamView])

  // ── Renovação das URLs assinadas ─────────────────────────────────────────────
  // Rebusca o recorte do começo até a quantidade já carregada e troca tudo de
  // uma vez. Não mexe em `reqId`: para a tela é a mesma lista, com URLs novas.
  const refreshUrls = async () => {
    const cur = page
    if (!cur || cur.reqId !== reqId || cur.error || refreshInFlight.current) return
    refreshInFlight.current = true
    try {
      const want = Math.max(cur.items.length, 1)
      let items: T[] = []
      let cursor: string | null = null
      let pages = 0
      do {
        const r: HistoryListResponse<T> = await fetchPage<T>(tab, query, teamView, { cursor, limit: REFRESH_PAGE })
        items = dedupe([...items, ...r.items])
        cursor = r.nextCursor
        pages++
      } while (cursor && items.length < want && pages < REFRESH_MAX_PAGES)
      setPage(prev => prev && prev.reqId === cur.reqId
        ? { ...prev, items, nextCursor: cursor, fetchedAt: Date.now() }
        : prev)
    } catch {
      // Sem barulho: a próxima tentativa (timer ou imagem quebrada) refaz.
    } finally {
      refreshInFlight.current = false
    }
  }

  const fetchedAt = page?.fetchedAt ?? 0
  useEffect(() => {
    if (!fetchedAt) return
    const tick = () => {
      if (document.visibilityState !== 'visible') return
      if (Date.now() - fetchedAt > URL_REFRESH_AFTER_MS) void refreshUrls()
    }
    const id = window.setInterval(tick, 60_000)
    document.addEventListener('visibilitychange', tick)
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', tick) }
  })

  const reportBrokenMedia = () => {
    // Uma imagem que não abre com a lista recém-carregada é problema do
    // arquivo, não da URL — renovar não resolveria e viraria um loop.
    if (fetchedAt && Date.now() - fetchedAt > 5 * 60 * 1000) void refreshUrls()
  }

  // ── Mais uma página ──────────────────────────────────────────────────────────
  const loadMore = () => {
    const cur = page
    if (!cur || cur.reqId !== reqId || !cur.nextCursor || moreInFlight.current) return
    moreInFlight.current = true
    setLoadingMore(true)
    setMoreError(null)
    fetchPage<T>(tab, query, teamView, { cursor: cur.nextCursor }).then(
      r => setPage(prev => prev && prev.reqId === cur.reqId
        ? { ...prev, items: dedupe([...prev.items, ...r.items]), nextCursor: r.nextCursor }
        : prev),
      err => setMoreError(errorMessage(err, 'Não deu para carregar mais. Tente de novo.')),
    ).finally(() => {
      moreInFlight.current = false
      setLoadingMore(false)
    })
  }

  const reload = () => setNonce(n => n + 1)

  const current = page && page.reqId === reqId ? page : null
  const sameTab = page && page.tab === tab ? page : null

  return {
    items: sameTab?.items ?? [],
    hasItems: !!sameTab && sameTab.items.length > 0,
    loading: !current,
    total: current?.total ?? sameTab?.total ?? null,
    hasMore: !!current?.nextCursor,
    loadingMore,
    error: current?.error ?? null,
    moreError,
    loadMore,
    reload,
    reportBrokenMedia,
  }
}

// ── Calendário do filtro de período ────────────────────────────────────────────

export interface PeriodCounts {
  days: Record<string, number>
  total: number
  partial: boolean
}

/** Contagem por dia do recorte (sem o período), buscada só quando o painel
 *  abre. Guarda por chave — reabrir o painel no mesmo recorte não refaz. */
export function usePeriodCounts({
  tab, query, teamView, enabled, version,
}: {
  tab: HistoryTab
  /** Filtros SEM from/to. */
  query: string
  teamView: boolean
  enabled: boolean
  /** Sobe depois de excluir/mover (ou num "tentar de novo"): conta de novo. */
  version: number
}): { data: PeriodCounts | null; loading: boolean; error: boolean } {
  const key = `${tab}?${query}#${version}`
  const [cache, setCache] = useState<Record<string, PeriodCounts | 'error'>>({})
  const hit = cache[key]

  useEffect(() => {
    if (!enabled || hit) return
    const ctrl = new AbortController()
    const p = new URLSearchParams(query)
    p.set('tab', tab)
    try { p.set('tz', Intl.DateTimeFormat().resolvedOptions().timeZone) } catch { /* servidor cai em São Paulo */ }
    if (teamView) p.set('scope', 'office')
    fetch(`/api/history/periods?${p}`, { signal: ctrl.signal, cache: 'no-store' })
      .then(r => (r.ok ? r.json() as Promise<PeriodCounts> : Promise.reject(new Error(String(r.status)))))
      .then(
        d => setCache(c => ({ ...c, [key]: d })),
        () => { if (!ctrl.signal.aborted) setCache(c => ({ ...c, [key]: 'error' })) },
      )
    return () => ctrl.abort()
  }, [enabled, hit, key, tab, query, teamView])

  return {
    data: hit && hit !== 'error' ? hit : null,
    loading: enabled && !hit,
    error: hit === 'error',
  }
}
