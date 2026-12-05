// ── Listagens do Histórico (SERVER-ONLY) ───────────────────────────────────────
//
// Uma função por aba, todas com o mesmo contrato: filtros VALIDADOS
// (lib/history/filters.ts) viram cláusulas na query, a página anda por cursor
// (created_at do último item) na ordem pedida, e a primeira página pode trazer
// o total do recorte. É isso que deixa o arquivo inteiro alcançável — antes a
// tela filtrava só os 60 itens já carregados.
//
// Escopo: renders, edições e vistas respeitam o escopo do Histórico
// (pessoal ou escritório — lib/history/scope.ts). Finalizar e Blocos 3D seguem
// pessoais (RLS da sessão), como sempre foram.
//
// Redação: as projeções são explícitas e as URLs saem assinadas aqui — mesmo
// padrão de lib/history/redact.ts.

import type { SupabaseClient } from '@supabase/supabase-js'
import { signRows, signStorageUrl } from '@/lib/storage/signed'
import { BLOCOS3D_JOB_COLUMNS, toJobView, type Blocos3DJobRow } from '@/lib/blocos3d/view'
import { editV3DisplayPrompt, editV3QualityLabel, engineDisplayLabel } from './generation-detail'
import { sanitizeRenderListRow, selectRenderList } from './redact'
import { applyHistoryScope, runScopedQuery, type HistoryScope } from './scope'
import type { HistoryFilters, HistoryTab } from './filters'
import type {
  Blocos3DItem, EditItem, FinalizeExportItem, HistoryListResponse, RenderItem, VistaItem,
} from './list-types'

/* eslint-disable @typescript-eslint/no-explicit-any -- builders PostgREST encadeados */
type Q = any

export const HISTORY_PAGE_SIZE = 60
export const HISTORY_MAX_PAGE_SIZE = 120

export interface ListCtx {
  scope:   HistoryScope
  /** Client de leitura do escopo (sessão em 'own', service-role em 'workspace'). */
  readSb:  SupabaseClient
  /** Client da sessão — RLS por user_id (abas pessoais e pastas). */
  session: SupabaseClient
  admin:   SupabaseClient
  userId:  string
}

export interface ListOpts {
  cursor?: string | null
  limit?: number
  withTotal?: boolean
}

/** Erro de leitura com o contexto do log já montado. */
export class HistoryListError extends Error {
  constructor(public where: string, public detail: { code?: string; message?: string } | null) {
    super(`[history/list] ${where}: ${detail?.code ?? ''} ${detail?.message ?? ''}`.trim())
  }
}

function pageLimit(n: number | undefined): number {
  if (!n || !Number.isFinite(n) || n <= 0) return HISTORY_PAGE_SIZE
  return Math.min(HISTORY_MAX_PAGE_SIZE, Math.floor(n))
}

/** Período + cursor + ordem. `col` é a coluna de data da tabela. */
function applyWindow(q: Q, f: HistoryFilters, cursor: string | null | undefined, col = 'created_at'): Q {
  const asc = f.order === 'asc'
  if (f.from) q = q.gte(col, f.from)
  if (f.to)   q = q.lt(col, f.to)
  if (cursor) q = asc ? q.gt(col, cursor) : q.lt(col, cursor)
  return q.order(col, { ascending: asc }).order('id', { ascending: asc })
}

/** Só o período (sem cursor/ordem) — pra contagens. */
function applyPeriod(q: Q, f: HistoryFilters, col = 'created_at'): Q {
  if (f.from) q = q.gte(col, f.from)
  if (f.to)   q = q.lt(col, f.to)
  return q
}

function nextCursorOf<T>(items: T[], limit: number, at: (t: T) => string): string | null {
  return items.length >= limit && items.length > 0 ? at(items[items.length - 1]) : null
}

// ── Renders ────────────────────────────────────────────────────────────────────

/** Ids que a pasta cobre: ela + as subpastas (a contagem do chip da pasta de
 *  topo sempre somou as filhas; agora o filtro bate com a contagem). Pastas
 *  são pessoais — a leitura vai pela sessão. */
export async function folderIdsFor(ctx: ListCtx, folder: string): Promise<string[]> {
  const { data } = await ctx.session
    .from('render_folders')
    .select('id')
    .eq('user_id', ctx.userId)
    .eq('parent_id', folder)
  return [folder, ...((data ?? []) as { id: string }[]).map(r => r.id)]
}

/** Cláusulas de conteúdo da aba Renders (tudo menos período/cursor/ordem). */
export function renderNarrow(f: HistoryFilters, folderIds: string[] | null): (q: Q) => Q {
  return (q: Q) => {
    if (f.folder === 'none') q = q.is('folder_id', null)
    else if (folderIds) q = q.in('folder_id', folderIds)

    // Motor só existe em render: filtrar por motor já implica o módulo.
    const mod = f.engine ? 'render' : f.module
    if (mod === 'upscale') q = q.eq('ambient', 'upscale')
    else if (mod === 'video') q = q.eq('ambient', 'video')
    else if (mod === 'render') q = q.not('ambient', 'in', '(upscale,video)')

    if (f.engine) q = q.eq('engine', f.engine)
    if (f.type)   q = q.eq('style', f.type)
    if (f.author) q = q.eq('user_id', f.author)
    if (f.q) {
      const like = `*${f.q}*`
      q = q.or(`ambient.ilike.${like},lighting.ilike.${like},style.ilike.${like}`)
    }
    return q
  }
}

async function renderFolderIds(ctx: ListCtx, f: HistoryFilters): Promise<string[] | null> {
  return f.folder !== 'all' && f.folder !== 'none' ? folderIdsFor(ctx, f.folder) : null
}

export async function listRenders(ctx: ListCtx, f: HistoryFilters, opts: ListOpts = {}): Promise<HistoryListResponse<RenderItem>> {
  const limit = pageLimit(opts.limit)
  const folderIds = await renderFolderIds(ctx, f)
  const narrow = renderNarrow(f, folderIds)
  const withTotal = !!opts.withTotal && !opts.cursor

  const res = await selectRenderList(ctx.readSb, ctx.scope, {
    cursor: opts.cursor,
    limit,
    order: f.order,
    count: withTotal,
    narrow: (q: Q) => applyPeriod(narrow(q), f),
  })
  if (res.error) throw new HistoryListError('renders', res.error)

  const rows = (res.data ?? []).map(sanitizeRenderListRow)
  const items = await signRows(ctx.admin, rows, ['input_url', 'output_url', 'preview_url']) as unknown as RenderItem[]
  return {
    items,
    nextCursor: nextCursorOf(items, limit, r => r.created_at),
    total: withTotal ? (res.count ?? null) : null,
  }
}

// ── Edições (editor v1 + Editar V3) ────────────────────────────────────────────
//
// Duas tabelas, uma lista. Cada página busca `limit` de cada fonte com o mesmo
// cursor, junta, ordena e corta em `limit`: o que sobrou de qualquer uma das
// duas é necessariamente posterior (na ordem pedida) ao último item entregue,
// então o próximo cursor não pula nada.

const EDIT_V1_COLUMNS = 'id, user_id, source_image_url, result_image_url, prompt, quality, nodes_cost, engine, created_at'
const EDIT_V3_COLUMNS = 'id, user_id, action_type, source_image_url, result_image_url, prompt, instruction, quality_mode, nodes_cost, model, created_at'

function editsV1Query(ctx: ListCtx, f: HistoryFilters, s: HistoryScope, cols: string, opts: { count?: boolean; head?: boolean }): Q {
  let q = applyHistoryScope(
    ctx.readSb.from('edits').select(cols, opts.count ? { count: 'exact', head: !!opts.head } : undefined), s,
  )
  if (f.q) q = q.ilike('prompt', `%${f.q}%`)
  return q
}

function editsV3Query(ctx: ListCtx, f: HistoryFilters, s: HistoryScope, cols: string, opts: { count?: boolean; head?: boolean }): Q {
  // Jobs rejeitados/falhos ficam de fora: não foram cobrados e o resultado
  // foi descartado.
  let q = applyHistoryScope(
    ctx.readSb.from('edit_v3_jobs').select(cols, opts.count ? { count: 'exact', head: !!opts.head } : undefined), s,
  )
    .eq('status', 'completed')
    .not('result_image_url', 'is', null)
  if (f.q) q = q.or(`instruction.ilike.*${f.q}*,prompt.ilike.*${f.q}*`)
  return q
}

export async function listEdits(ctx: ListCtx, f: HistoryFilters, opts: ListOpts = {}): Promise<HistoryListResponse<EditItem>> {
  const limit = pageLimit(opts.limit)
  const withTotal = !!opts.withTotal && !opts.cursor

  const [v1, v3] = await Promise.all([
    runScopedQuery(ctx.scope, s => applyWindow(editsV1Query(ctx, f, s, EDIT_V1_COLUMNS, { count: withTotal }), f, opts.cursor).limit(limit)),
    runScopedQuery(ctx.scope, s => applyWindow(editsV3Query(ctx, f, s, EDIT_V3_COLUMNS, { count: withTotal }), f, opts.cursor).limit(limit)),
  ]) as Array<{ data: Record<string, any>[] | null; error: { code?: string; message?: string } | null; count?: number | null }>

  if (v1.error) throw new HistoryListError('edits', v1.error)
  // A fonte do V3 não derruba a aba inteira (ex.: ambiente sem a tabela).
  if (v3.error) console.error('[history/list] edit_v3_jobs:', v3.error.code, v3.error.message)

  const v1Rows: EditItem[] = (v1.data ?? []).map(e => ({
    id: e.id, user_id: e.user_id ?? null,
    source_image_url: e.source_image_url ?? null, result_image_url: e.result_image_url ?? null,
    prompt: e.prompt || 'Edição', quality: e.quality || 'padrão', nodes_cost: e.nodes_cost ?? null,
    engine: engineDisplayLabel(e.engine), created_at: e.created_at,
  }))
  const v3Rows: EditItem[] = (v3.error ? [] : v3.data ?? []).map(j => ({
    id: j.id, user_id: j.user_id ?? null,
    source_image_url: j.source_image_url ?? null, result_image_url: j.result_image_url ?? null,
    prompt: editV3DisplayPrompt(j), quality: editV3QualityLabel(j.quality_mode), nodes_cost: j.nodes_cost ?? null,
    engine: engineDisplayLabel(j.model), created_at: j.created_at,
  }))

  const asc = f.order === 'asc'
  // Timestamps ISO do PostgREST (sempre UTC, mesmo formato) — comparação de
  // texto basta.
  const merged = [...v1Rows, ...v3Rows]
    .sort((a, b) => asc ? a.created_at.localeCompare(b.created_at) : b.created_at.localeCompare(a.created_at))
    .slice(0, limit)

  const items = await signRows(ctx.admin, merged as unknown as Record<string, unknown>[], ['source_image_url', 'result_image_url']) as unknown as EditItem[]
  return {
    items,
    nextCursor: nextCursorOf(items, limit, e => e.created_at),
    total: withTotal ? (v1.count ?? 0) + (v3.error ? 0 : v3.count ?? 0) : null,
  }
}

// ── Vistas ─────────────────────────────────────────────────────────────────────

const VISTA_COLUMNS = 'id, space_id, user_id, image_url, axis_label, quality, is_edited, created_at'

function vistasQuery(ctx: ListCtx, f: HistoryFilters, s: HistoryScope, cols: string, opts: { count?: boolean; head?: boolean }): Q {
  let q = applyHistoryScope(
    ctx.readSb.from('vistas').select(cols, opts.count ? { count: 'exact', head: !!opts.head } : undefined), s,
  )
    .eq('status', 'completed')
    .not('image_url', 'is', null)
  if (f.q) q = q.ilike('axis_label', `%${f.q}%`)
  return q
}

export async function listVistas(ctx: ListCtx, f: HistoryFilters, opts: ListOpts = {}): Promise<HistoryListResponse<VistaItem>> {
  const limit = pageLimit(opts.limit)
  const withTotal = !!opts.withTotal && !opts.cursor
  const res = await runScopedQuery(ctx.scope, s =>
    applyWindow(vistasQuery(ctx, f, s, VISTA_COLUMNS, { count: withTotal }), f, opts.cursor).limit(limit),
  ) as { data: Record<string, unknown>[] | null; error: { code?: string; message?: string } | null; count?: number | null }
  if (res.error) throw new HistoryListError('vistas', res.error)

  const items = await signRows(ctx.admin, res.data ?? [], ['image_url']) as unknown as VistaItem[]
  return {
    items,
    nextCursor: nextCursorOf(items, limit, v => v.created_at),
    total: withTotal ? (res.count ?? null) : null,
  }
}

// ── Finalizar (versões exportadas — pessoais) ──────────────────────────────────

function finalizeQuery(ctx: ListCtx, cols: string, opts: { count?: boolean; head?: boolean }): Q {
  return ctx.session
    .from('finalize_exports')
    .select(cols, opts.count ? { count: 'exact', head: !!opts.head } : undefined)
    .eq('user_id', ctx.userId)
}

export async function listFinalizeExports(ctx: ListCtx, f: HistoryFilters, opts: ListOpts = {}): Promise<HistoryListResponse<FinalizeExportItem>> {
  const limit = pageLimit(opts.limit)
  const withTotal = !!opts.withTotal && !opts.cursor
  const res = await applyWindow(
    finalizeQuery(ctx, 'id, project_id, png_url, format, width, height, created_at, finalize_projects(name)', { count: withTotal }),
    f, opts.cursor,
  ).limit(limit) as { data: Record<string, any>[] | null; error: { code?: string; message?: string } | null; count?: number | null }
  if (res.error) throw new HistoryListError('finalize_exports', res.error)

  const items: FinalizeExportItem[] = await Promise.all((res.data ?? []).map(async x => ({
    id: x.id,
    project_id: x.project_id ?? null,
    project_name: (Array.isArray(x.finalize_projects) ? x.finalize_projects[0]?.name : x.finalize_projects?.name) ?? null,
    png_url: await signStorageUrl(ctx.admin, x.png_url),
    format: String(x.format ?? 'png'),
    width: x.width ?? null,
    height: x.height ?? null,
    created_at: x.created_at,
  })))
  return {
    items,
    nextCursor: nextCursorOf(items, limit, x => x.created_at),
    total: withTotal ? (res.count ?? null) : null,
  }
}

// ── Blocos 3D (pessoais) ───────────────────────────────────────────────────────

function blocosQuery(ctx: ListCtx, cols: string, opts: { count?: boolean; head?: boolean }): Q {
  return ctx.session
    .from('blocos3d_jobs')
    .select(cols, opts.count ? { count: 'exact', head: !!opts.head } : undefined)
    .eq('user_id', ctx.userId)
}

export async function listBlocos3d(ctx: ListCtx, f: HistoryFilters, opts: ListOpts = {}): Promise<HistoryListResponse<Blocos3DItem>> {
  const limit = pageLimit(opts.limit)
  const withTotal = !!opts.withTotal && !opts.cursor
  const res = await applyWindow(blocosQuery(ctx, BLOCOS3D_JOB_COLUMNS, { count: withTotal }), f, opts.cursor)
    .limit(limit) as { data: Blocos3DJobRow[] | null; error: { code?: string; message?: string } | null; count?: number | null }
  if (res.error) throw new HistoryListError('blocos3d_jobs', res.error)

  // Sem URLs de modelo na lista — o detalhe completo vem do próprio módulo.
  const items = await Promise.all((res.data ?? []).map(row => toJobView(ctx.admin, row, { includeModelUrls: false })))
  return {
    items,
    nextCursor: nextCursorOf(items, limit, j => j.createdAt),
    total: withTotal ? (res.count ?? null) : null,
  }
}

// ── Uma porta para as cinco abas ───────────────────────────────────────────────

export async function listHistoryTab(
  tab: HistoryTab, ctx: ListCtx, f: HistoryFilters, opts: ListOpts = {},
): Promise<HistoryListResponse> {
  switch (tab) {
    case 'renders':   return listRenders(ctx, f, opts)
    case 'edits':     return listEdits(ctx, f, opts)
    case 'vistas':    return listVistas(ctx, f, opts)
    case 'finalizar': return listFinalizeExports(ctx, f, opts)
    case 'blocos3d':  return listBlocos3d(ctx, f, opts)
  }
}

// ── Calendário: quantas gerações por dia ───────────────────────────────────────
//
// Alimenta o filtro de período (ano → mês → dia). Lê SÓ created_at do recorte
// (todos os filtros menos o período), em páginas de 1.000 — o teto de linhas do
// PostgREST — e agrupa por dia no fuso de quem pediu. Sem RPC nem migration:
// mesmo o maior histórico de escritório de hoje cabe em poucas páginas, e o
// teto abaixo segura um caso fora da curva (marca `partial`).

const PERIOD_PAGE = 1000
export const PERIOD_MAX_ROWS = 20_000

type CountOpts = { count?: boolean; head?: boolean }

interface PeriodSource {
  name: string
  /** Fonte secundária: se falhar, o calendário segue sem ela. */
  optional?: boolean
  /** true = respeita o escopo do Histórico (e o fallback de runScopedQuery). */
  scoped: boolean
  build: (s: HistoryScope, cols: string, o: CountOpts) => Q
}

async function periodSources(tab: HistoryTab, ctx: ListCtx, f: HistoryFilters): Promise<PeriodSource[]> {
  switch (tab) {
    case 'renders': {
      const narrow = renderNarrow(f, await renderFolderIds(ctx, f))
      return [{
        name: 'renders', scoped: true,
        build: (s, cols, o) => narrow(applyHistoryScope(
          ctx.readSb.from('renders').select(cols, o.count ? { count: 'exact', head: !!o.head } : undefined),
          s, { excludeInternalTest: true },
        )),
      }]
    }
    case 'edits': return [
      { name: 'edits',        scoped: true,                 build: (s, cols, o) => editsV1Query(ctx, f, s, cols, o) },
      { name: 'edit_v3_jobs', scoped: true, optional: true, build: (s, cols, o) => editsV3Query(ctx, f, s, cols, o) },
    ]
    case 'vistas':    return [{ name: 'vistas',           scoped: true,  build: (s, cols, o) => vistasQuery(ctx, f, s, cols, o) }]
    case 'finalizar': return [{ name: 'finalize_exports', scoped: false, build: (_s, cols, o) => finalizeQuery(ctx, cols, o) }]
    case 'blocos3d':  return [{ name: 'blocos3d_jobs',    scoped: false, build: (_s, cols, o) => blocosQuery(ctx, cols, o) }]
  }
}

type PgResult<T> = { data: T | null; error: { code?: string; message?: string } | null; count?: number | null }

export async function periodDayCounts(
  tab: HistoryTab, ctx: ListCtx, f: HistoryFilters,
  /** Instante ISO → 'AAAA-MM-DD' no fuso de quem pediu (zonedDayKeyFormatter). */
  dayKey: (iso: string) => string | null,
): Promise<{ days: Record<string, number>; total: number; partial: boolean }> {
  // O período não entra: o calendário mostra o arquivo inteiro para escolher.
  const noPeriod: HistoryFilters = { ...f, from: null, to: null }
  const sources = await periodSources(tab, ctx, noPeriod)
  const days: Record<string, number> = {}
  let total = 0
  let partial = false

  for (const src of sources) {
    const run = <T>(fn: (s: HistoryScope) => PromiseLike<PgResult<T>>): Promise<PgResult<T>> =>
      src.scoped ? runScopedQuery(ctx.scope, fn) : Promise.resolve(fn(ctx.scope))

    const head = await run<null>(s => src.build(s, 'id', { count: true, head: true }))
    if (head.error) {
      if (src.optional) { console.error(`[history/periods] ${src.name}:`, head.error.code, head.error.message); continue }
      throw new HistoryListError(`periods ${src.name}`, head.error)
    }
    const count = head.count ?? 0
    total += count
    if (count > PERIOD_MAX_ROWS) partial = true
    const rows = Math.min(count, PERIOD_MAX_ROWS)

    const pages = await Promise.all(Array.from({ length: Math.ceil(rows / PERIOD_PAGE) }, (_, i) =>
      run<{ created_at: string }[]>(s => src.build(s, 'created_at', {})
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(i * PERIOD_PAGE, Math.min(rows, (i + 1) * PERIOD_PAGE) - 1)),
    ))
    for (const page of pages) {
      if (page.error) {
        if (src.optional) { console.error(`[history/periods] ${src.name}:`, page.error.code, page.error.message); break }
        throw new HistoryListError(`periods ${src.name}`, page.error)
      }
      for (const row of page.data ?? []) {
        const k = dayKey(row.created_at)
        if (k) days[k] = (days[k] ?? 0) + 1
      }
    }
  }
  return { days, total, partial }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

