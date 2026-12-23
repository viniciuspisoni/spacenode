// ── Filtros do Histórico ───────────────────────────────────────────────────────
//
// Vocabulário ÚNICO entre a tela (app/app/history) e as rotas de listagem
// (/api/history/list e /api/history/periods). Client-safe: nada de import de
// servidor aqui.
//
// Por que os filtros moram no servidor: até dez/2026 a tela filtrava, buscava e
// ordenava só o que já estava carregado (60 por vez). Quem tinha 1.000 renders
// clicava numa pasta, ou pedia "Mais antigos", e via só o recorte da primeira
// página — as imagens antigas pareciam ter sumido (relato da Muda Arquitetura).
// Agora cada filtro vira cláusula na query e a contagem vem do banco.

export const HISTORY_TABS = ['renders', 'edits', 'vistas', 'finalizar', 'blocos3d'] as const
export type HistoryTab = typeof HISTORY_TABS[number]

export function isHistoryTab(v: unknown): v is HistoryTab {
  return typeof v === 'string' && (HISTORY_TABS as readonly string[]).includes(v)
}

/** Abas com busca por texto (as outras não têm texto do usuário para buscar). */
export const SEARCHABLE_TABS: ReadonlySet<HistoryTab> = new Set(['renders', 'edits', 'vistas'])

export type SortOrder = 'desc' | 'asc'
export type RenderModule = 'render' | 'upscale' | 'video'
export type ProjectType = 'interior' | 'exterior'

/** Motores de render filtráveis: id = valor de renders.engine, label = nome de
 *  produto (o mesmo de engineDisplayLabel em lib/history/generation-detail). */
export const ENGINE_FILTERS = [
  { id: 'mai27flash', label: 'Rigel 3.0' },
  { id: 'seedream55', label: 'Antares 3.0' },
  { id: 'nb21',       label: 'Quasar 3.0' },
  { id: 'nb3',        label: 'Regulus 3.0' },
  { id: 'mai27',      label: 'Sirius 3.0' },
  { id: 'nbpro',      label: 'Vega 3.0' },
  { id: 'vega',       label: 'Vega' },
  { id: 'quasar',     label: 'Quasar' },
  { id: 'pulsar',     label: 'Pulsar' },
  { id: 'orion',      label: 'Orion' },
] as const
export type EngineFilterId = typeof ENGINE_FILTERS[number]['id']

export function isEngineFilterId(v: unknown): v is EngineFilterId {
  return ENGINE_FILTERS.some(e => e.id === v)
}

export function engineFilterLabel(id: EngineFilterId): string {
  return ENGINE_FILTERS.find(e => e.id === id)?.label ?? id
}

export const MODULE_LABELS: Record<RenderModule, string> = {
  render:  'Renderizar',
  upscale: 'Ampliar',
  video:   'Animar',
}

export const TYPE_LABELS: Record<ProjectType, string> = {
  interior: 'Interior',
  exterior: 'Exterior',
}

export interface HistoryFilters {
  order:  SortOrder
  /** Início do período, ISO (inclusivo). */
  from:   string | null
  /** Fim do período, ISO (exclusivo). */
  to:     string | null
  /** Busca por texto, já higienizada (sanitizeSearch). */
  q:      string
  // ── Só na aba Renders ──
  /** 'all' | 'none' (sem pasta) | id da pasta (a de topo inclui as subpastas). */
  folder: string
  module: RenderModule | null
  type:   ProjectType | null
  engine: EngineFilterId | null
  /** user_id do autor — só no histórico de escritório. */
  author: string | null
}

export const DEFAULT_FILTERS: HistoryFilters = {
  order: 'desc', from: null, to: null, q: '',
  folder: 'all', module: null, type: null, engine: null, author: null,
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Instante ISO 8601 que o Postgres aceita sem surpresa (data + hora). */
export function isIsoInstant(v: unknown): v is string {
  return typeof v === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})$/.test(v)
    && !Number.isNaN(Date.parse(v))
}

/** Texto de busca seguro para os filtros lógicos do PostgREST: vírgula,
 *  parênteses, aspas e curingas quebrariam o `or=(...)` (ou virariam curinga
 *  sem querer). Sobra letra, número, espaço e pontuação simples. */
export function sanitizeSearch(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw
    .normalize('NFC')
    .replace(/[,()*%\\"':;]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
}

/** Filtros → query string. Só escreve o que difere do padrão. */
export function filtersToParams(f: HistoryFilters, params = new URLSearchParams()): URLSearchParams {
  if (f.order !== 'desc') params.set('order', f.order)
  if (f.from)   params.set('from', f.from)
  if (f.to)     params.set('to', f.to)
  if (f.q)      params.set('q', f.q)
  if (f.folder !== 'all') params.set('folder', f.folder)
  if (f.module) params.set('module', f.module)
  if (f.type)   params.set('type', f.type)
  if (f.engine) params.set('engine', f.engine)
  if (f.author) params.set('author', f.author)
  return params
}

/** Query string → filtros VALIDADOS. Valor estranho vira o padrão — nunca
 *  chega cru numa cláusula do banco. */
export function parseFilters(params: URLSearchParams): HistoryFilters {
  const get = (k: string) => params.get(k)
  const folder = get('folder')
  const mod    = get('module')
  const type   = get('type')
  const engine = get('engine')
  const author = get('author')
  const from   = get('from')
  const to     = get('to')
  return {
    order:  get('order') === 'asc' ? 'asc' : 'desc',
    from:   isIsoInstant(from) ? from : null,
    to:     isIsoInstant(to) ? to : null,
    q:      sanitizeSearch(get('q')),
    folder: folder === 'none' || (folder && UUID_RE.test(folder)) ? folder : 'all',
    module: mod === 'render' || mod === 'upscale' || mod === 'video' ? mod : null,
    type:   type === 'interior' || type === 'exterior' ? type : null,
    engine: isEngineFilterId(engine) ? engine : null,
    author: author && UUID_RE.test(author) ? author : null,
  }
}

/** Quantos filtros de conteúdo (painel "Filtros") estão ligados. */
export function activeContentFilters(f: HistoryFilters): number {
  return [f.module, f.type, f.engine, f.author].filter(Boolean).length
}

// ── Período ────────────────────────────────────────────────────────────────────
//
// O período é escolhido em dia/mês/ano LOCAIS (o fuso do navegador — no Brasil,
// o de quem está olhando) e viaja como dois instantes ISO. As contagens do
// calendário usam o mesmo fuso (/api/history/periods?tz=), então "4 de
// dezembro" no calendário e no filtro são o mesmo intervalo.

export type PeriodSel =
  | { kind: 'all' }
  | { kind: 'year';  year: number }
  | { kind: 'month'; year: number; month: number }               // month 1–12
  | { kind: 'day';   year: number; month: number; day: number }
  | { kind: 'range'; start: string; end: string }                // 'AAAA-MM-DD', ambos inclusivos
  | { kind: 'last';  days: number }                              // últimos N dias, hoje incluso

export const MONTHS_PT = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
] as const

export const MONTHS_SHORT_PT = [
  'jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez',
] as const

const pad = (n: number) => String(n).padStart(2, '0')

/** Chave AAAA-MM-DD de um instante no fuso LOCAL. */
export function localDayKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Chave AAAA-MM de um instante no fuso LOCAL. */
export function localMonthKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}

export function parseDayKey(key: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key)
  if (!m) return null
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3])
  const d = new Date(year, month - 1, day)
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null
  return { year, month, day }
}

/** Instantes [from, to) de um período, no fuso local. `to` é exclusivo. */
export function periodBounds(sel: PeriodSel, now = new Date()): { from: string | null; to: string | null } {
  const iso = (y: number, m: number, d: number) => new Date(y, m - 1, d).toISOString()
  switch (sel.kind) {
    case 'all':   return { from: null, to: null }
    case 'year':  return { from: iso(sel.year, 1, 1), to: iso(sel.year + 1, 1, 1) }
    case 'month': return { from: iso(sel.year, sel.month, 1), to: iso(sel.year, sel.month + 1, 1) }
    case 'day':   return { from: iso(sel.year, sel.month, sel.day), to: iso(sel.year, sel.month, sel.day + 1) }
    case 'last': {
      const days = Math.max(1, Math.floor(sel.days))
      const y = now.getFullYear(), m = now.getMonth() + 1, d = now.getDate()
      return { from: iso(y, m, d - (days - 1)), to: iso(y, m, d + 1) }
    }
    case 'range': {
      const a = parseDayKey(sel.start)
      const b = parseDayKey(sel.end)
      if (!a || !b) return { from: null, to: null }
      // Intervalo digitado ao contrário vale do mesmo jeito.
      const [lo, hi] = sel.start <= sel.end ? [a, b] : [b, a]
      return { from: iso(lo.year, lo.month, lo.day), to: iso(hi.year, hi.month, hi.day + 1) }
    }
  }
}

function dayLabel(y: number, m: number, d: number, withYear = true): string {
  return `${d} de ${MONTHS_PT[m - 1]}${withYear ? ` de ${y}` : ''}`
}

/** Rótulo do período em português corrente ("novembro de 2026"). */
export function periodLabel(sel: PeriodSel): string {
  switch (sel.kind) {
    case 'all':   return 'Todo o período'
    case 'year':  return String(sel.year)
    case 'month': return `${MONTHS_PT[sel.month - 1]} de ${sel.year}`
    case 'day':   return dayLabel(sel.year, sel.month, sel.day)
    case 'last':  return sel.days === 1 ? 'Hoje' : `Últimos ${sel.days} dias`
    case 'range': {
      const a = parseDayKey(sel.start)
      const b = parseDayKey(sel.end)
      if (!a || !b) return 'Intervalo'
      const [lo, hi] = sel.start <= sel.end ? [a, b] : [b, a]
      if (lo.year === hi.year && lo.month === hi.month && lo.day === hi.day) return dayLabel(lo.year, lo.month, lo.day)
      if (lo.year === hi.year && lo.month === hi.month) return `${lo.day} a ${hi.day} de ${MONTHS_PT[lo.month - 1]} de ${lo.year}`
      if (lo.year === hi.year) return `${dayLabel(lo.year, lo.month, lo.day, false)} a ${dayLabel(hi.year, hi.month, hi.day)}`
      return `${dayLabel(lo.year, lo.month, lo.day)} a ${dayLabel(hi.year, hi.month, hi.day)}`
    }
  }
}

export function samePeriod(a: PeriodSel, b: PeriodSel): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** Soma as contagens diárias (AAAA-MM-DD → n) por ano e por mês. */
export function rollupDays(days: Record<string, number>): {
  years:  Map<number, number>
  months: Map<string, number>   // 'AAAA-MM'
} {
  const years  = new Map<number, number>()
  const months = new Map<string, number>()
  for (const [key, n] of Object.entries(days)) {
    const y = Number(key.slice(0, 4))
    if (!Number.isFinite(y)) continue
    years.set(y, (years.get(y) ?? 0) + n)
    const mk = key.slice(0, 7)
    months.set(mk, (months.get(mk) ?? 0) + n)
  }
  return { years, months }
}

/** Grade do mês para o calendário: semanas de domingo a sábado, com null nos
 *  dias de fora do mês. */
export function monthGrid(year: number, month: number): Array<Array<number | null>> {
  const first = new Date(year, month - 1, 1).getDay()           // 0 = domingo
  const total = new Date(year, month, 0).getDate()
  const cells: Array<number | null> = [
    ...Array.from({ length: first }, () => null),
    ...Array.from({ length: total }, (_, i) => i + 1),
  ]
  while (cells.length % 7) cells.push(null)
  const weeks: Array<Array<number | null>> = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return weeks
}

/** Chave AAAA-MM-DD de um instante num fuso IANA (servidor). Fuso inválido cai
 *  em America/Sao_Paulo — o de quase todo mundo que usa o produto. */
export function zonedDayKeyFormatter(tz: string | null | undefined): (iso: string) => string | null {
  let fmt: Intl.DateTimeFormat
  try {
    fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' })
  } catch {
    fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' })
  }
  return (iso: string) => {
    const t = Date.parse(iso)
    if (Number.isNaN(t)) return null
    // en-CA formata AAAA-MM-DD.
    return fmt.format(new Date(t))
  }
}
