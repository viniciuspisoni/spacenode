'use client'

// Histórico na identidade do 3.0 (referência: components/landing3).
//
// O que mudou de fundo, além do desenho: a tela não filtra mais nada sozinha.
// Busca, pasta, módulo, tipo, motor, autor, período e ordem viram parâmetros
// de /api/history/list, e o banco devolve o recorte já contado. Antes tudo
// isso rodava sobre as 60 linhas carregadas — quem tinha anos de renders
// pedia "Mais antigos" ou abria uma pasta e via só um pedaço do começo
// (relato da Muda Arquitetura). Ver lib/history/filters.ts.

import { Fragment, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { GenerationDetailDrawer } from '@/components/history/GenerationDetailDrawer'
import type { GenerationKind } from '@/lib/history/generation-detail'
import { Sheet, SettingGroup } from '@/components/app/glass'
import { isModuleEnabled } from '@/lib/nav/modules-config'
import {
  DEFAULT_FILTERS, ENGINE_FILTERS, MODULE_LABELS, SEARCHABLE_TABS, TYPE_LABELS,
  activeContentFilters, engineFilterLabel, filtersToParams, periodBounds, periodLabel, sanitizeSearch,
  type EngineFilterId, type HistoryFilters, type HistoryTab, type PeriodSel, type ProjectType, type RenderModule,
} from '@/lib/history/filters'
import {
  itemCreatedAt,
  type AnyHistoryItem, type Blocos3DItem, type EditItem, type FinalizeExportItem,
  type HistoryListResponse, type RenderItem, type VistaItem,
} from '@/lib/history/list-types'
import { useHistoryList, usePeriodCounts } from './useHistoryList'
import { PeriodPanel, type Today } from './PeriodPanel'
import {
  BlocoCard, EditCard, FinalizeCard, RenderCard, SkeletonCard, VistaCard, renderDownload,
  type AuthorInfo,
} from './cards'
import { SERVER_TZ, cardDate, monthKeyOf, monthTitle, useHydrated } from './dates'
import s from './history.module.css'

export type { AuthorInfo }

// parent_id null = pasta de topo (cliente); preenchido = subpasta (projeto).
// Dois níveis no máximo — ver /api/folders.
interface Folder {
  id: string
  name: string
  parent_id: string | null
  created_at: string
}

interface FolderCounts {
  counts:  Record<string, number>
  unfiled: number
  total:   number
}

interface Props {
  initialTab:    HistoryTab
  /** Primeira página de Renders sem filtro, já do servidor. null = falhou lá; o client tenta de novo. */
  initialPage:   HistoryListResponse<RenderItem> | null
  folderCounts:  FolderCounts
  credits:       number
  folders:       Folder[]
  authors:       Record<string, AuthorInfo>
  currentUserId: string
  /** Histórico do ESCRITÓRIO (owner/admin): a grade traz a equipe inteira.
   *  Quem decide as linhas é o servidor (lib/history/scope.ts). */
  teamView:      boolean
  /** Item aberto ao chegar (?item=), vindo do clique num aviso de Web Push. */
  initialItem?:  string | null
}

// ── Abas ───────────────────────────────────────────────────────────────────────

interface TabSpec {
  id: HistoryTab
  label: string
  noun: [string, string]
  search?: string
  empty: { title: string; line: string; text: string; cta?: { href: string; label: string } }
}

const TABS: TabSpec[] = [
  {
    id: 'renders', label: 'Renders', noun: ['geração', 'gerações'],
    search: 'Buscar por ambiente, luz ou estilo',
    empty: {
      title: 'Nada gerado', line: 'ainda.',
      text: 'Renders, ampliações e animações aparecem aqui assim que ficam prontos.',
      cta: { href: '/app/generate', label: 'Gerar o primeiro render' },
    },
  },
  {
    id: 'edits', label: 'Edições', noun: ['edição', 'edições'],
    search: 'Buscar pelo pedido da edição',
    empty: {
      title: 'Nenhuma edição', line: 'ainda.',
      text: 'As edições localizadas feitas no Editar ficam guardadas aqui.',
      cta: { href: '/app/editar', label: 'Abrir o Editar' },
    },
  },
  {
    id: 'vistas', label: 'Vistas', noun: ['vista', 'vistas'],
    search: 'Buscar pelo nome da vista',
    empty: {
      title: 'Nenhuma vista', line: 'ainda.',
      text: 'As vistas geradas dentro dos Spaces aparecem aqui.',
    },
  },
  {
    id: 'finalizar', label: 'Finalizar', noun: ['versão', 'versões'],
    empty: {
      title: 'Nenhuma versão', line: 'exportada.',
      text: 'No Finalizar, exporte com “Salvar como versão no projeto” para guardar aqui.',
      cta: { href: '/app/finalizar', label: 'Abrir o Finalizar' },
    },
  },
  {
    id: 'blocos3d', label: 'Blocos 3D', noun: ['bloco', 'blocos'],
    empty: {
      title: 'Nenhum bloco', line: 'ainda.',
      text: 'Os modelos 3D gerados no Blocos 3D ficam guardados aqui.',
      cta: { href: '/app/blocos-3d', label: 'Abrir o Blocos 3D' },
    },
  },
]

const tabSpec = (id: HistoryTab) => TABS.find(t => t.id === id) ?? TABS[0]

/** Os filtros que a aba entende. Pasta, módulo, tipo, motor e autor são da aba
 *  Renders; período e ordem valem para todas; busca, para as que têm texto. */
function effectiveFilters(tab: HistoryTab, f: HistoryFilters): HistoryFilters {
  if (tab === 'renders') return f
  return {
    ...DEFAULT_FILTERS,
    order: f.order, from: f.from, to: f.to,
    q: SEARCHABLE_TABS.has(tab) ? f.q : '',
  }
}

const fmt = (n: number) => n.toLocaleString('pt-BR')
const plural = (n: number, noun: [string, string]) => `${fmt(n)} ${n === 1 ? noun[0] : noun[1]}`
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

// Contagem "cheia" de uma pasta de topo: ela + as subpastas. É o mesmo recorte
// que o filtro da pasta devolve (lib/history/lists.ts → folderIdsFor).
function aggregateFolderCount(folderId: string, folders: Folder[], counts: Record<string, number>): number {
  return (counts[folderId] ?? 0) + folders
    .filter(f => f.parent_id === folderId)
    .reduce((sum, child) => sum + (counts[child.id] ?? 0), 0)
}

// As três perguntas do histórico (confirmar, nomear, avisar) — sem confirm/
// prompt/alert nativos.
type AskSpec =
  | { kind: 'confirm'; title: string; message: string; confirmLabel: string }
  | { kind: 'prompt';  title: string; message?: string; placeholder: string; confirmLabel: string }
  | { kind: 'alert';   title: string; message: string }

export function HistoryClient({
  initialTab, initialPage, folderCounts, credits, folders, authors, currentUserId, teamView, initialItem,
}: Props) {
  const router = useRouter()
  const hydrated = useHydrated()
  const tz = hydrated ? undefined : SERVER_TZ

  const [today] = useState<Today>(() => {
    const d = new Date()
    return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() }
  })

  // ── Aba e filtros ────────────────────────────────────────────────────────────
  const [tab, setTab] = useState<HistoryTab>(initialTab)
  const [filters, setFilters] = useState<HistoryFilters>(DEFAULT_FILTERS)
  const [period, setPeriod] = useState<PeriodSel>({ kind: 'all' })
  const [searchText, setSearchText] = useState('')
  const searchTimer = useRef<number | null>(null)
  const [panel, setPanel] = useState<'period' | 'filters' | null>(null)
  const [periodVersion, setPeriodVersion] = useState(0)

  const spec = tabSpec(tab)
  const eff = effectiveFilters(tab, filters)
  const query = filtersToParams(eff).toString()
  const periodQuery = filtersToParams({ ...eff, from: null, to: null }).toString()
  const searchable = SEARCHABLE_TABS.has(tab)
  const contentCount = tab === 'renders' ? activeContentFilters(filters) : 0
  const isFiltered = !!(eff.q || eff.from || eff.to || contentCount || (tab === 'renders' && filters.folder !== 'all'))

  const list = useHistoryList({
    tab, query, teamView,
    initial: initialPage && initialTab === 'renders' ? { tab: 'renders', query: '', page: initialPage } : null,
  })
  const periods = usePeriodCounts({ tab, query: periodQuery, teamView, enabled: panel === 'period', version: periodVersion })

  // Ao trocar o recorte, a grade volta para o começo dos resultados (sem
  // perder o cabeçalho de vista se a pessoa já estava lá em cima).
  const scrollerRef = useRef<HTMLDivElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)
  const toResults = () => {
    const sc = scrollerRef.current
    const anchor = resultsRef.current
    if (!sc || !anchor) return
    const top = Math.max(0, anchor.offsetTop - 140)
    if (sc.scrollTop > top) sc.scrollTo({ top })
  }

  const patchFilters = (patch: Partial<HistoryFilters>) => {
    setFilters(f => ({ ...f, ...patch }))
    toResults()
  }

  const choosePeriod = (sel: PeriodSel) => {
    const { from, to } = periodBounds(sel, new Date())
    setPeriod(sel)
    patchFilters({ from, to })
    // Ano e mês descem para o próximo nível; dia, atalho e intervalo fecham.
    if (sel.kind !== 'year' && sel.kind !== 'month') setPanel(null)
  }

  const onSearch = (v: string) => {
    setSearchText(v)
    if (searchTimer.current) window.clearTimeout(searchTimer.current)
    searchTimer.current = window.setTimeout(() => patchFilters({ q: sanitizeSearch(v) }), 300)
  }
  const clearSearch = () => {
    if (searchTimer.current) window.clearTimeout(searchTimer.current)
    setSearchText('')
    patchFilters({ q: '' })
  }

  const clearAll = () => {
    if (searchTimer.current) window.clearTimeout(searchTimer.current)
    setSearchText('')
    setPeriod({ kind: 'all' })
    setFilters(f => ({ ...DEFAULT_FILTERS, order: f.order }))
    toResults()
  }

  // ── Detalhe ──────────────────────────────────────────────────────────────────
  const [detail, setDetail] = useState<{ kind: GenerationKind; id: string } | null>(
    () => initialItem ? { kind: 'render', id: initialItem } : null,
  )
  const closeDetail = () => {
    setDetail(null)
    // Veio de um aviso (?item=): tira o parâmetro para recarregar não reabrir.
    const url = new URL(window.location.href)
    if (url.searchParams.has('item')) {
      url.searchParams.delete('item')
      window.history.replaceState(null, '', url.pathname + url.search)
    }
  }

  // ── Perguntas ────────────────────────────────────────────────────────────────
  // ask() devolve promessa — as chamadas leem como `if (!await confirm(…))`.
  // askSpec não é limpo ao fechar: a folha precisa do conteúdo na saída.
  const [askSpec, setAskSpec] = useState<AskSpec | null>(null)
  const [askOpen, setAskOpen] = useState(false)
  const askResolve = useRef<((v: string | boolean | null) => void) | null>(null)

  const runAsk = (q: AskSpec) => {
    askResolve.current?.(q.kind === 'prompt' ? null : false)
    setAskSpec(q)
    setAskOpen(true)
    return new Promise<string | boolean | null>(resolve => { askResolve.current = resolve })
  }
  const settleAsk = (value: string | boolean | null) => {
    setAskOpen(false)
    askResolve.current?.(value)
    askResolve.current = null
  }
  const askConfirm = async (title: string, message: string, confirmLabel: string) =>
    (await runAsk({ kind: 'confirm', title, message, confirmLabel })) === true
  const askAlert = (title: string, message: string) => runAsk({ kind: 'alert', title, message })
  const askPrompt = async (title: string, placeholder: string, confirmLabel: string) => {
    const v = await runAsk({ kind: 'prompt', title, placeholder, confirmLabel })
    return typeof v === 'string' ? v : null
  }

  // ── Seleção (só Renders) ─────────────────────────────────────────────────────
  // Ver o trabalho do escritório não é poder apagar o dos colegas:
  // /api/renders/batch filtra por user_id no servidor, então o id de um colega
  // sumiria em silêncio depois de "apagados para sempre". A seleção só alcança
  // o que é de quem olha.
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [busy, setBusy] = useState(false)
  const [moveOpen, setMoveOpen] = useState(false)

  const renderItems = tab === 'renders' ? (list.items as RenderItem[]) : []
  const canManage = (r: RenderItem) => !r.user_id || r.user_id === currentUserId
  const selectedRenders = renderItems.filter(r => selected.has(r.id))
  const selectedManageableIds = selectedRenders.filter(canManage).map(r => r.id)
  const manageableLoaded = renderItems.filter(canManage)
  const allSelected = manageableLoaded.length > 0 && manageableLoaded.every(r => selected.has(r.id))

  const exitSelect = () => { setSelectMode(false); setSelected(new Set()) }
  const toggleOne = (id: string) => setSelected(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  const startSelectWith = (id: string) => { setSelectMode(true); setSelected(new Set([id])) }

  const changeTab = (t: HistoryTab) => {
    if (t === tab) return
    setTab(t)
    exitSelect()
    if (t !== 'renders' && panel === 'filters') setPanel(null)
    // Só a URL — sem navegação: recarregar a página volta para a mesma aba.
    window.history.replaceState(null, '', t === 'renders' ? window.location.pathname : `?tab=${t}`)
  }

  /** Depois de excluir/mover/criar: grade, calendário e contagens do servidor. */
  const afterMutation = () => {
    list.reload()
    setPeriodVersion(v => v + 1)
    router.refresh()
  }

  const handleDownload = async () => {
    if (selectedRenders.length === 0 || busy) return
    setBusy(true)
    try {
      const hrefs = selectedRenders.map(renderDownload).filter((h): h is string => !!h)
      for (let i = 0; i < hrefs.length; i++) {
        const a = document.createElement('a')
        a.href = hrefs[i]
        a.rel = 'noopener'
        document.body.appendChild(a)
        a.click()
        a.remove()
        // O navegador junta downloads disparados de uma vez; um respiro entre eles.
        if (i < hrefs.length - 1) await sleep(350)
      }
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async () => {
    if (selectedManageableIds.length === 0 || busy) return
    const n = selectedManageableIds.length
    const ok = await askConfirm(
      'Excluir renders',
      `${n} render${n !== 1 ? 's' : ''} ${n !== 1 ? 'serão apagados' : 'será apagado'} para sempre. Esta ação não pode ser desfeita.`,
      `Excluir ${n} render${n !== 1 ? 's' : ''}`,
    )
    if (!ok) return
    setBusy(true)
    try {
      const res = await fetch('/api/renders/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: selectedManageableIds, action: 'delete' }),
      })
      if (!res.ok) {
        const { error } = await res.json().catch(() => ({ error: 'Falha ao excluir' }))
        await askAlert('Não deu para excluir', error || 'Falha ao excluir')
        return
      }
      exitSelect()
      afterMutation()
    } finally {
      setBusy(false)
    }
  }

  const handleMove = async (folderId: string | null) => {
    if (selectedManageableIds.length === 0 || busy) return
    setBusy(true)
    try {
      const res = await fetch('/api/renders/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: selectedManageableIds, action: 'move', folder_id: folderId }),
      })
      if (!res.ok) {
        const { error } = await res.json().catch(() => ({ error: 'Falha ao mover' }))
        await askAlert('Não deu para mover', error || 'Falha ao mover')
        return
      }
      setMoveOpen(false)
      exitSelect()
      afterMutation()
    } finally {
      setBusy(false)
    }
  }

  // ── Pastas ───────────────────────────────────────────────────────────────────
  const topFolders = folders.filter(f => !f.parent_id)
  const subfoldersOf = (id: string) => folders.filter(f => f.parent_id === id)
  const activeFolder = folders.find(f => f.id === filters.folder) ?? null
  // Pasta de topo aberta: a própria (filtro numa pasta de topo) ou a mãe
  // (filtro numa subpasta) — o chip da mãe segue visível para "subir".
  const expandedParentId = activeFolder ? (activeFolder.parent_id ?? activeFolder.id) : null

  const createFolder = async (parentId?: string | null): Promise<Folder | null> => {
    const isSub = parentId != null
    const name = (await askPrompt(isSub ? 'Nova subpasta' : 'Nova pasta', isSub ? 'Nome da subpasta' : 'Nome da pasta', 'Criar'))?.trim()
    if (!name) return null
    setBusy(true)
    try {
      const res = await fetch('/api/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isSub ? { name, parent_id: parentId } : { name }),
      })
      if (!res.ok) {
        const fallback = isSub ? 'Falha ao criar subpasta' : 'Falha ao criar pasta'
        const { error } = await res.json().catch(() => ({ error: fallback }))
        await askAlert('Não deu para criar', error || fallback)
        return null
      }
      const { folder } = await res.json()
      router.refresh()
      return folder as Folder
    } finally {
      setBusy(false)
    }
  }

  const deleteFolder = async (folder: Folder) => {
    // Subpastas saem em cascata (ON DELETE CASCADE); renders nunca são apagados.
    const childIds = subfoldersOf(folder.id).map(c => c.id)
    const direct = folderCounts.counts[folder.id] ?? 0
    const cascade = direct + childIds.reduce((sum, id) => sum + (folderCounts.counts[id] ?? 0), 0)
    const msg = childIds.length > 0
      ? `A pasta e ${childIds.length} subpasta${childIds.length !== 1 ? 's' : ''} somem. ${cascade} render${cascade !== 1 ? 's' : ''} dentro delas ficará${cascade !== 1 ? 'ão' : ''} sem pasta — nenhum é apagado.`
      : direct > 0
        ? `${direct === 1 ? 'O render' : `Os ${direct} renders`} dentro dela fica${direct === 1 ? '' : 'm'} sem pasta — nenhum é apagado.`
        : 'A pasta está vazia.'
    if (!await askConfirm(`Excluir "${folder.name}"`, msg, 'Excluir pasta')) return
    setBusy(true)
    try {
      const res = await fetch(`/api/folders/${folder.id}`, { method: 'DELETE' })
      if (!res.ok) {
        const { error } = await res.json().catch(() => ({ error: 'Falha ao excluir pasta' }))
        await askAlert('Não deu para excluir', error || 'Falha ao excluir pasta')
        return
      }
      if (filters.folder === folder.id || childIds.includes(filters.folder)) patchFilters({ folder: 'all' })
      afterMutation()
    } finally {
      setBusy(false)
    }
  }

  // ── Rolagem infinita ─────────────────────────────────────────────────────────
  // Botão "Carregar mais" continua lá: sem IntersectionObserver, ou depois de
  // um erro (que desliga o automático para não insistir em loop).
  const sentinelRef = useRef<HTMLDivElement>(null)
  const { hasMore, loading, loadingMore, moreError, loadMore } = list
  useEffect(() => {
    const el = sentinelRef.current
    const root = scrollerRef.current
    if (!el || !root || !hasMore || loading || moreError || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      entries => { if (entries.some(e => e.isIntersecting)) loadMore() },
      { root, rootMargin: '1200px 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [hasMore, loading, loadingMore, moreError, loadMore])

  // ── Grade agrupada por mês ───────────────────────────────────────────────────
  const groups: Array<{ key: string; items: AnyHistoryItem[] }> = []
  for (const it of list.items) {
    const key = monthKeyOf(itemCreatedAt(it), tz)
    const last = groups[groups.length - 1]
    if (last && last.key === key) last.items.push(it)
    else groups.push({ key, items: [it] })
  }

  const authorOf = (uid: string | null | undefined): AuthorInfo | null | undefined =>
    teamView ? (uid ? authors[uid] : undefined) : null
  const brokenMedia = list.reportBrokenMedia

  const renderCard = (it: AnyHistoryItem) => {
    const date = cardDate(itemCreatedAt(it), tz, today.year)
    switch (tab) {
      case 'renders': {
        const r = it as RenderItem
        const manageable = canManage(r)
        return (
          <RenderCard
            key={r.id}
            r={r}
            author={authorOf(r.user_id)}
            date={date}
            selectMode={selectMode}
            selected={selected.has(r.id)}
            manageable={manageable}
            onToggle={() => toggleOne(r.id)}
            onStartSelect={() => startSelectWith(r.id)}
            onOpen={() => setDetail({ kind: 'render', id: r.id })}
            onBroken={brokenMedia}
          />
        )
      }
      case 'edits': {
        const e = it as EditItem
        return <EditCard key={e.id} it={e} author={authorOf(e.user_id)} date={date} onOpen={() => setDetail({ kind: 'edit', id: e.id })} onBroken={brokenMedia} />
      }
      case 'vistas': {
        const v = it as VistaItem
        return <VistaCard key={v.id} v={v} author={authorOf(v.user_id)} date={date} onOpen={() => setDetail({ kind: 'vista', id: v.id })} onBroken={brokenMedia} />
      }
      case 'finalizar': {
        const x = it as FinalizeExportItem
        return <FinalizeCard key={x.id} x={x} date={date} onBroken={brokenMedia} />
      }
      case 'blocos3d': {
        const b = it as Blocos3DItem
        return <BlocoCard key={b.id} it={b} date={date} onBroken={brokenMedia} />
      }
    }
  }

  // ── Opções do painel de filtros ──────────────────────────────────────────────
  const authorOptions = Object.entries(authors)
    .map(([uid, a]) => ({ uid, label: `${a.name || a.email || 'Sem nome'}${uid === currentUserId ? ' (você)' : ''}` }))
    .sort((a, b) => (a.uid === currentUserId ? -1 : b.uid === currentUserId ? 1 : a.label.localeCompare(b.label, 'pt-BR')))

  const setModule = (m: RenderModule | null) =>
    // Motor só existe em Renderizar: trocar para Ampliar/Animar limpa o motor.
    patchFilters({ module: m, engine: m === 'render' || m === null ? filters.engine : null })
  const setEngine = (e: EngineFilterId | null) =>
    patchFilters({ engine: e, module: e ? 'render' : filters.module })

  // ── Chips do recorte ativo ───────────────────────────────────────────────────
  type ChipKey = 'period' | 'q' | 'folder' | 'module' | 'type' | 'engine' | 'author'
  const chips: Array<{ key: ChipKey; label: string }> = []
  if (period.kind !== 'all') chips.push({ key: 'period', label: periodLabel(period) })
  if (eff.q) chips.push({ key: 'q', label: `“${eff.q}”` })
  if (tab === 'renders') {
    if (activeFolder) chips.push({ key: 'folder', label: `Pasta: ${activeFolder.name}` })
    if (filters.folder === 'none') chips.push({ key: 'folder', label: 'Sem pasta' })
    if (filters.module) chips.push({ key: 'module', label: MODULE_LABELS[filters.module] })
    if (filters.type) chips.push({ key: 'type', label: TYPE_LABELS[filters.type] })
    if (filters.engine) chips.push({ key: 'engine', label: engineFilterLabel(filters.engine) })
    if (filters.author) chips.push({ key: 'author', label: authorOptions.find(o => o.uid === filters.author)?.label ?? 'Autor' })
  }
  const clearChip = (key: ChipKey) => {
    switch (key) {
      case 'period': return choosePeriod({ kind: 'all' })
      case 'q':      return clearSearch()
      case 'folder': return patchFilters({ folder: 'all' })
      case 'module': return setModule(null)
      case 'type':   return patchFilters({ type: null })
      case 'engine': return setEngine(null)
      case 'author': return patchFilters({ author: null })
    }
  }

  const total = list.total
  const loaded = list.items.length
  const showFolders = tab === 'renders' && (folderCounts.total > 0 || folders.length > 0)
  const emptyTab = !list.loading && !list.error && loaded === 0 && !isFiltered
  const emptyCut = !list.loading && !list.error && loaded === 0 && isFiltered

  return (
    <div className={s.page}>
      <div className={s.scroller} ref={scrollerRef}>
        <div className={s.inner}>

          {/* ── Abertura ── */}
          <div className={s.headTop}>
            <p className={s.eyebrow}>Histórico{teamView ? ' · escritório' : ''}</p>
            <Link href="/app/billing" className={s.balance} title="Saldo de nodes">
              <span className={s.balanceDot} aria-hidden />
              <b>{fmt(credits)}</b> nodes
            </Link>
          </div>
          <header className={s.head}>
            <h1 className={s.title}>
              {teamView ? 'O acervo do escritório,' : 'Seu acervo,'}
              <span>do primeiro ao último.</span>
            </h1>
            <div className={s.headFact} aria-live="polite">
              <strong>{total != null ? fmt(total) : '—'}</strong>
              <span>{spec.noun[1]} {isFiltered ? 'neste recorte' : 'no total'}</span>
            </div>
          </header>

          {/* ── Abas ── */}
          <div className={s.tabs} role="tablist" aria-label="Tipo de geração">
            {TABS.map(t => (
              <button
                key={t.id}
                type="button"
                role="tab"
                className={s.tab}
                aria-selected={t.id === tab}
                onClick={() => changeTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
          {(tab === 'finalizar' || tab === 'blocos3d') && teamView && (
            <p className={s.panelHint} style={{ margin: '-12px 0 20px' }}>
              {tab === 'finalizar' ? 'As versões do Finalizar' : 'Os Blocos 3D'} seguem pessoais: aqui aparecem só as suas.
            </p>
          )}

          {/* ── Ferramentas ── */}
          <div className={s.toolbar}>
            {searchable ? (
              <div className={s.search}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
                  <circle cx="11" cy="11" r="7.5" /><path d="M21 21l-4.6-4.6" />
                </svg>
                <input
                  type="search"
                  placeholder={spec.search}
                  aria-label={spec.search}
                  value={searchText}
                  onChange={e => onSearch(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Escape' && searchText) clearSearch() }}
                />
                {searchText && (
                  <button type="button" className={s.searchClear} onClick={clearSearch} aria-label="Limpar busca">✕</button>
                )}
              </div>
            ) : <div style={{ flex: 1 }} />}

            <button
              type="button"
              className={`${s.pill} ${period.kind !== 'all' ? s.pillOn : ''}`}
              aria-expanded={panel === 'period'}
              onClick={() => setPanel(p => (p === 'period' ? null : 'period'))}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <rect x="3" y="4.5" width="18" height="16.5" rx="2" /><path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
              </svg>
              {period.kind === 'all' ? 'Período' : periodLabel(period)}
            </button>

            {tab === 'renders' && (
              <button
                type="button"
                className={`${s.pill} ${contentCount ? s.pillOn : ''}`}
                aria-expanded={panel === 'filters'}
                onClick={() => setPanel(p => (p === 'filters' ? null : 'filters'))}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
                  <path d="M4 6h16M7 12h10M10 18h4" />
                </svg>
                Filtros
                {contentCount > 0 && <span className={s.pillBadge}>{contentCount}</span>}
              </button>
            )}

            <button
              type="button"
              className={s.pill}
              onClick={() => patchFilters({ order: filters.order === 'desc' ? 'asc' : 'desc' })}
              title="Inverter a ordem"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                {filters.order === 'desc'
                  ? <path d="M12 4v16M6 14l6 6 6-6" />
                  : <path d="M12 20V4M6 10l6-6 6 6" />}
              </svg>
              {filters.order === 'desc' ? 'Mais recentes' : 'Mais antigos'}
            </button>

            {tab === 'renders' && loaded > 0 && (
              selectMode ? (
                <>
                  <button
                    type="button"
                    className={s.pill}
                    onClick={() => setSelected(allSelected ? new Set() : new Set(manageableLoaded.map(r => r.id)))}
                  >
                    {allSelected ? 'Limpar seleção' : 'Selecionar carregados'}
                  </button>
                  <button type="button" className={`${s.pill} ${s.pillOn}`} onClick={exitSelect}>Cancelar</button>
                </>
              ) : (
                <button type="button" className={s.pill} onClick={() => { setSelectMode(true); setSelected(new Set()) }}>
                  Selecionar
                </button>
              )
            )}
          </div>

          {/* ── Painéis ── */}
          {panel === 'period' && (
            <PeriodPanel
              key={`${tab}-${periodVersion}`}
              value={period}
              onChange={choosePeriod}
              counts={periods.data}
              loading={periods.loading}
              error={periods.error}
              onRetry={() => setPeriodVersion(v => v + 1)}
              noun={spec.noun}
              today={today}
            />
          )}

          {panel === 'filters' && tab === 'renders' && (
            <div className={s.panel} role="region" aria-label="Filtros">
              <div className={s.panelRow}>
                <span className={s.panelLabel}>Módulo</span>
                <Choice pressed={!filters.module} onClick={() => setModule(null)}>Todos</Choice>
                {(Object.keys(MODULE_LABELS) as RenderModule[]).map(m => (
                  <Choice key={m} pressed={filters.module === m} onClick={() => setModule(m)}>{MODULE_LABELS[m]}</Choice>
                ))}
              </div>
              <div className={s.panelRow}>
                <span className={s.panelLabel}>Tipo</span>
                <Choice pressed={!filters.type} onClick={() => patchFilters({ type: null })}>Todos</Choice>
                {(Object.keys(TYPE_LABELS) as ProjectType[]).map(t => (
                  <Choice key={t} pressed={filters.type === t} onClick={() => patchFilters({ type: t })}>{TYPE_LABELS[t]}</Choice>
                ))}
              </div>
              <div className={s.panelRow}>
                <span className={s.panelLabel}>Motor</span>
                <Choice pressed={!filters.engine} onClick={() => setEngine(null)}>Todos</Choice>
                {ENGINE_FILTERS.map(e => (
                  <Choice key={e.id} pressed={filters.engine === e.id} onClick={() => setEngine(e.id)}>{e.label}</Choice>
                ))}
              </div>
              {teamView && authorOptions.length > 1 && (
                <div className={s.panelRow}>
                  <span className={s.panelLabel}>Autor</span>
                  <Choice pressed={!filters.author} onClick={() => patchFilters({ author: null })}>Todos</Choice>
                  {authorOptions.map(a => (
                    <Choice key={a.uid} pressed={filters.author === a.uid} onClick={() => patchFilters({ author: a.uid })}>{a.label}</Choice>
                  ))}
                </div>
              )}
              <div className={s.panelRow}>
                <span className={s.panelLabel} />
                <p className={s.panelHint}>Motor vale para o Renderizar — escolher um já filtra o módulo.</p>
              </div>
            </div>
          )}

          {/* ── Pastas (Renders) ── */}
          {showFolders && (
            <>
              <div className={s.folders}>
                <FolderChip active={filters.folder === 'all'} label="Todos" count={folderCounts.total} onClick={() => patchFilters({ folder: 'all' })} />
                <FolderChip active={filters.folder === 'none'} label="Sem pasta" count={folderCounts.unfiled} onClick={() => patchFilters({ folder: 'none' })} />
                {topFolders.map(f => (
                  <FolderChip
                    key={f.id}
                    active={filters.folder === f.id}
                    open={expandedParentId === f.id}
                    label={f.name}
                    count={aggregateFolderCount(f.id, folders, folderCounts.counts)}
                    onClick={() => patchFilters({ folder: f.id })}
                    onDelete={() => void deleteFolder(f)}
                  />
                ))}
                <button type="button" className={s.folderAdd} onClick={() => void createFolder()} disabled={busy}>+ Nova pasta</button>
              </div>
              {expandedParentId && (
                <div className={s.subfolders}>
                  <span>Dentro de {topFolders.find(f => f.id === expandedParentId)?.name}</span>
                  {subfoldersOf(expandedParentId).map(sf => (
                    <FolderChip
                      key={sf.id}
                      active={filters.folder === sf.id}
                      label={sf.name}
                      count={folderCounts.counts[sf.id] ?? 0}
                      onClick={() => patchFilters({ folder: sf.id })}
                      onDelete={() => void deleteFolder(sf)}
                    />
                  ))}
                  <button type="button" className={s.folderAdd} onClick={() => void createFolder(expandedParentId)} disabled={busy}>+ Nova subpasta</button>
                </div>
              )}
            </>
          )}

          {/* ── Recorte ativo ── */}
          {chips.length > 0 && (
            <div className={s.activeRow}>
              {chips.map(c => (
                <button key={c.key} type="button" className={s.activeChip} onClick={() => clearChip(c.key)} aria-label={`Remover filtro ${c.label}`}>
                  {c.label}<span aria-hidden>✕</span>
                </button>
              ))}
              {chips.length > 1 && <button type="button" className={s.linkBtn} onClick={clearAll}>Limpar tudo</button>}
            </div>
          )}

          {/* ── Resultado ── */}
          <div ref={resultsRef} className={s.meta} hidden={emptyTab || emptyCut}>
            <span>
              {list.loading && loaded === 0
                ? 'Carregando…'
                : total != null
                  ? <>Mostrando <strong>{fmt(loaded)}</strong> de <strong>{plural(total, spec.noun)}</strong></>
                  : <>Mostrando <strong>{fmt(loaded)}</strong></>}
            </span>
            {selectMode && tab === 'renders' && (
              <span>Marque os seus renders para baixar, mover ou excluir.</span>
            )}
          </div>

          {list.error && (
            <div className={s.notice} role="alert">
              {list.error}
              <button type="button" className={s.linkBtn} onClick={list.reload}>Tentar de novo</button>
            </div>
          )}

          {emptyTab ? (
            <div className={s.empty}>
              <h3>{spec.empty.title}<span>{spec.empty.line}</span></h3>
              <p>{spec.empty.text}</p>
              {spec.empty.cta && (tab !== 'vistas' || isModuleEnabled('spaces')) && (
                <Link href={spec.empty.cta.href} className={s.cta}>{spec.empty.cta.label} →</Link>
              )}
            </div>
          ) : emptyCut ? (
            <div className={s.empty}>
              <h3>Nada neste<span>recorte.</span></h3>
              <p>Nenhum resultado com estes filtros. Tente outro período ou tire um filtro.</p>
              <button type="button" className={s.cta} onClick={clearAll}>Limpar filtros</button>
            </div>
          ) : list.loading && loaded === 0 ? (
            <div className={s.grid} aria-busy>
              {Array.from({ length: 8 }, (_, i) => <SkeletonCard key={i} />)}
            </div>
          ) : (
            <div className={s.grid} data-stale={list.loading} aria-busy={list.loading}>
              {groups.map((g, gi) => {
                const { month, year } = monthTitle(g.key)
                // A contagem do mês só é certa quando o mês acabou de carregar.
                const complete = gi < groups.length - 1 || !list.hasMore
                return (
                  <Fragment key={g.key}>
                    <div className={s.group}>
                      <h2>{month} <span>{year}</span></h2>
                      {complete && <span>{plural(g.items.length, spec.noun)}</span>}
                    </div>
                    {g.items.map(renderCard)}
                  </Fragment>
                )
              })}
            </div>
          )}

          {/* ── Mais ── */}
          {loaded > 0 && list.hasMore && !list.loading && (
            <div className={s.more}>
              <div ref={sentinelRef} aria-hidden />
              {total != null && total > 0 && (
                <div className={s.progress} aria-hidden><span style={{ width: `${Math.min(100, (loaded / total) * 100)}%` }} /></div>
              )}
              <span>{fmt(loaded)}{total != null ? ` de ${fmt(total)}` : ''}</span>
              {list.moreError && <span role="alert">{list.moreError}</span>}
              <button type="button" className={s.pill} onClick={list.loadMore} disabled={list.loadingMore}>
                {list.loadingMore ? 'Carregando…' : list.moreError ? 'Tentar de novo' : 'Carregar mais'}
              </button>
            </div>
          )}
          {loaded > 0 && !list.hasMore && !list.loading && total != null && total > 12 && (
            <p className={s.end}>
              {filters.order === 'desc' ? 'Chegou ao começo' : 'Chegou ao fim'} — {plural(total, spec.noun)}{isFiltered ? ' neste recorte' : ''}.
            </p>
          )}
        </div>
      </div>

      {/* ── Barra da seleção ── */}
      {selectMode && tab === 'renders' && (
        <div className={s.dock} role="toolbar" aria-label="Ações da seleção">
          <span>{selected.size} selecionado{selected.size !== 1 ? 's' : ''}</span>
          <button type="button" className={`${s.pill} ${s.pillSolid}`} onClick={handleDownload} disabled={busy || selected.size === 0}>Baixar</button>
          <button type="button" className={s.pill} onClick={() => setMoveOpen(true)} disabled={busy || selectedManageableIds.length === 0}>Mover</button>
          <button type="button" className={`${s.pill} ${s.pillDanger}`} onClick={handleDelete} disabled={busy || selectedManageableIds.length === 0}>Excluir</button>
          <button type="button" className={s.pill} onClick={exitSelect} aria-label="Sair da seleção">✕</button>
        </div>
      )}

      {detail && (
        <GenerationDetailDrawer kind={detail.kind} id={detail.id} onClose={closeDetail} />
      )}

      <MoveSheet
        open={moveOpen}
        folders={folders}
        count={selectedManageableIds.length}
        busy={busy}
        onClose={() => setMoveOpen(false)}
        onPick={handleMove}
        onCreate={async () => {
          // Fecha esta folha antes de perguntar o nome: duas folhas abertas
          // brigam pela trava de rolagem do <body>.
          setMoveOpen(false)
          const f = await createFolder()
          if (f) await handleMove(f.id)
        }}
      />

      <AskSheet spec={askSpec} open={askOpen} onSettle={settleAsk} />
    </div>
  )
}

// ── Peças ──────────────────────────────────────────────────────────────────────

function Choice({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" className={s.choice} aria-pressed={pressed} onClick={onClick}>{children}</button>
  )
}

function FolderChip({
  active, open, label, count, onClick, onDelete,
}: {
  active: boolean
  open?: boolean
  label: string
  count: number
  onClick: () => void
  onDelete?: () => void
}) {
  return (
    <div className={s.folder} data-active={active} data-open={!!open}>
      <button type="button" onClick={onClick} aria-pressed={active}>
        {label}<small>{fmt(count)}</small>
      </button>
      {onDelete && (
        <button
          type="button"
          className={s.folderDelete}
          onClick={e => { e.stopPropagation(); onDelete() }}
          title={`Excluir a pasta ${label}`}
          aria-label={`Excluir a pasta ${label}`}
        >
          ✕
        </button>
      )}
    </div>
  )
}

// ── Folhas (kit do app) ────────────────────────────────────────────────────────

function AskSheet({
  spec, open, onSettle,
}: {
  spec: AskSpec | null
  open: boolean
  onSettle: (value: string | boolean | null) => void
}) {
  const [text, setText] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    // Cada abertura reinicia o campo — o nome da pasta anterior não volta.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (open) setText('')
  }, [open, spec])

  // A folha puxa o foco para si 40 ms depois de abrir
  // (components/app/glass/Sheet.tsx); o campo obrigatório precisa dele depois.
  useEffect(() => {
    if (!open || spec?.kind !== 'prompt') return
    const t = window.setTimeout(() => inputRef.current?.focus(), 90)
    return () => window.clearTimeout(t)
  }, [open, spec])

  const cancel = () => onSettle(spec?.kind === 'prompt' ? null : false)

  return (
    <Sheet open={open} title={spec?.title ?? ''} doneLabel={spec?.kind === 'alert' ? 'Fechar' : 'Cancelar'} onClose={cancel}>
      {spec && (
        <>
          {spec.message && <p className="spn-hint" style={{ marginTop: 0 }}>{spec.message}</p>}
          {spec.kind === 'prompt' && (
            <input
              ref={inputRef}
              className="spn-input"
              style={{ marginTop: 12 }}
              value={text}
              placeholder={spec.placeholder}
              onChange={e => setText(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && text.trim()) onSettle(text.trim()) }}
            />
          )}
          {spec.kind !== 'alert' && (
            <button
              className="spn-cta"
              style={{ marginTop: 18 }}
              disabled={spec.kind === 'prompt' && !text.trim()}
              onClick={() => onSettle(spec.kind === 'prompt' ? text.trim() : true)}
            >
              {spec.confirmLabel}
            </button>
          )}
        </>
      )}
    </Sheet>
  )
}

function FolderIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z" />
    </svg>
  )
}

function MoveSheet({
  open, folders, count, busy, onClose, onPick, onCreate,
}: {
  open: boolean
  folders: Folder[]
  count: number
  busy: boolean
  onClose: () => void
  onPick: (folderId: string | null) => void
  onCreate: () => void | Promise<void>
}) {
  return (
    <Sheet open={open} title="Mover para pasta" onClose={onClose} doneLabel="Cancelar">
      <p className="spn-hint" style={{ marginTop: 0, marginBottom: 12 }}>
        {count} render{count !== 1 ? 's' : ''} selecionado{count !== 1 ? 's' : ''}.
      </p>
      <SettingGroup>
        {folders.filter(f => !f.parent_id).map(f => (
          <Fragment key={f.id}>
            <button className="spn-row" onClick={() => onPick(f.id)} disabled={busy}>
              <span className="spn-row-ico" aria-hidden><FolderIcon /></span>
              <span className="spn-row-title">{f.name}</span>
            </button>
            {folders.filter(sf => sf.parent_id === f.id).map(sf => (
              <button key={sf.id} className="spn-row" style={{ paddingLeft: 40 }} onClick={() => onPick(sf.id)} disabled={busy}>
                <span className="spn-row-ico" aria-hidden><FolderIcon /></span>
                <span className="spn-row-title" style={{ fontWeight: 400 }}>{sf.name}</span>
              </button>
            ))}
          </Fragment>
        ))}
        <button className="spn-row" onClick={() => onCreate()} disabled={busy}>
          <span className="spn-row-ico" aria-hidden>+</span>
          <span className="spn-row-title" style={{ color: 'var(--color-text-secondary)' }}>Nova pasta…</span>
        </button>
      </SettingGroup>
      <button className="spn-ghost" style={{ width: '100%', marginTop: 14 }} onClick={() => onPick(null)} disabled={busy}>
        Tirar da pasta
      </button>
    </Sheet>
  )
}
