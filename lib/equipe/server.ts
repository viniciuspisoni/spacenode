// Equipe 3.0 · leitura no servidor. SERVER-ONLY (service-role).
//
// Quem autoriza é o papel no workspace (getActiveWorkspace) e o plano do dono
// (hasTeamModule): as tabelas novas não têm policy de RLS, então nada aqui pode
// ser chamado sem antes passar por getTeamContext.
//
// Tolerância de deploy: workspace_reviews, workspace_styles e
// workspace_usage_monthly nascem na migration 20261205101917 (aplicada em prod
// em 05/12/2026). Num banco sem ela, as leituras devolvem vazio (erro 42P01 /
// PGRST205) e a tela segue sem revisões, estilos e consumo, em vez de quebrar.

import type { SupabaseClient } from '@supabase/supabase-js'
import { getActiveWorkspace, type ActiveWorkspace } from '@/lib/workspaces/context'
import { getSeatLimit, hasMemberQuotas, hasTeamModule } from '@/lib/plans'
import { signRows } from '@/lib/storage/signed'
import { renderCardLabels } from '@/lib/history/card-labels'
import { sanitizeRenderListRow } from '@/lib/history/redact'
import type { RenderItem } from '@/lib/history/list-types'
import { TEAM_TOOL_LABELS, toolOfGeneration, type GenerationKind, type TeamTool } from './tools'
import { isReviewStatus } from './reviews'
import { quasar35FlagOn } from '@/lib/render3/access'
import { render3ShownEngine } from '@/lib/render3/config'
import { isOwnMaterialUrl, rowToStyle, type TeamMaterial, type TeamStyle } from './styles'
import type { UsageRow } from './usage'
import type { ReviewWithImage, TeamGeneration, TeamMember, TeamReview } from './types'

export type { ReviewWithImage, TeamGeneration, TeamMember, TeamReview } from './types'

export interface TeamContext {
  ws: ActiveWorkspace
  isManager: boolean
  ownerPlan: string
  seatLimit: number
  /** Módulo Equipe ligado (dono no Pro ou acima). */
  teamEnabled: boolean
  quotasEnabled: boolean
}

export async function getTeamContext(
  admin: SupabaseClient,
  userId: string,
): Promise<TeamContext | null> {
  const ws = await getActiveWorkspace(admin, userId)
  if (!ws) return null
  const { data: owner } = await admin.from('profiles').select('plan').eq('id', ws.ownerId).maybeSingle()
  const ownerPlan = (owner?.plan as string | undefined) ?? 'free'
  return {
    ws,
    isManager: ws.role === 'owner' || ws.role === 'admin',
    ownerPlan,
    seatLimit: getSeatLimit(ownerPlan),
    teamEnabled: hasTeamModule(ownerPlan),
    quotasEnabled: hasMemberQuotas(ownerPlan),
  }
}

/** Tabela/view ainda não criada (migration pendente). */
export function isMissingRelation(error: { code?: string } | null | undefined): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205'
}

// ── Pessoas ─────────────────────────────────────────────────────────────────

export async function listMembers(admin: SupabaseClient, workspaceId: string): Promise<TeamMember[]> {
  const { data } = await admin
    .from('workspace_members')
    .select('user_id, role, created_at, monthly_node_cap, profile:profiles!inner ( full_name, email )')
    .eq('workspace_id', workspaceId)
    .eq('status', 'active')
  return (data ?? []).map((m) => {
    const prof = (m as unknown as { profile: { full_name: string | null; email: string | null } }).profile
    const cap = (m as { monthly_node_cap?: number | null }).monthly_node_cap
    return {
      userId: m.user_id as string,
      name: prof?.full_name?.trim() || prof?.email || 'Sem nome',
      email: prof?.email ?? '',
      role: m.role as TeamMember['role'],
      joinedAt: (m.created_at as string | null) ?? null,
      cap: typeof cap === 'number' ? cap : null,
    }
  })
}

// ── Gerações (mural e revisões) ─────────────────────────────────────────────

const RENDER_COLS = 'id, user_id, input_url, output_url, preview_url, ambient, style, lighting, engine, resolution, nodes_charged, cost_credits, review_status, created_at, status'
const EDIT_COLS = 'id, user_id, result_image_url, engine, nodes_cost, review_status, created_at'
const VISTA_COLS = 'id, user_id, image_url, nodes_cost, review_status, created_at, status'

type Row = Record<string, unknown>

async function renderRowsToItems(admin: SupabaseClient, rows: Row[]): Promise<TeamGeneration[]> {
  const signed = await signRows(admin, rows, ['input_url', 'output_url', 'preview_url'])
  return signed.map((raw) => {
    const r = sanitizeRenderListRow(raw)
    const labels = renderCardLabels(r as unknown as RenderItem)
    // Vídeo: a imagem de partida serve de capa (o mp4 não cabe numa grade).
    const isVideo = r.ambient === 'video'
    return {
      kind: 'render' as const,
      id: String(r.id),
      userId: String(r.user_id),
      thumbUrl: ((isVideo ? (r.input_url ?? null) : (r.preview_url ?? r.output_url)) as string | null) ?? null,
      isVideo,
      tool: toolOfGeneration('render', r.ambient as string | null),
      title: labels.title,
      sub: labels.sub || TEAM_TOOL_LABELS[toolOfGeneration('render', r.ambient as string | null)],
      nodes: labels.nodes,
      createdAt: String(r.created_at),
      reviewStatus: (r.review_status as string | null) ?? null,
    }
  })
}

async function editRowsToItems(admin: SupabaseClient, rows: Row[]): Promise<TeamGeneration[]> {
  const signed = await signRows(admin, rows, ['result_image_url'])
  return signed.map((e) => ({
    kind: 'edit' as const,
    id: String(e.id),
    userId: String(e.user_id),
    thumbUrl: (e.result_image_url as string | null) ?? null,
    isVideo: false,
    tool: 'editar' as const,
    title: 'Edição',
    sub: 'Editar',
    nodes: Number(e.nodes_cost ?? 0),
    createdAt: String(e.created_at),
    reviewStatus: (e.review_status as string | null) ?? null,
  }))
}

async function vistaRowsToItems(admin: SupabaseClient, rows: Row[]): Promise<TeamGeneration[]> {
  const signed = await signRows(admin, rows, ['image_url'])
  return signed.map((v) => ({
    kind: 'vista' as const,
    id: String(v.id),
    userId: String(v.user_id),
    thumbUrl: (v.image_url as string | null) ?? null,
    isVideo: false,
    tool: 'spaces' as const,
    title: 'Vista',
    sub: 'Spaces',
    nodes: Number(v.nodes_cost ?? 0),
    createdAt: String(v.created_at),
    reviewStatus: (v.review_status as string | null) ?? null,
  }))
}

export interface FeedQuery {
  userId?: string | null
  tool?: TeamTool | null
  from?: string | null
  to?: string | null
  /** created_at da última geração da página anterior. */
  cursor?: string | null
  limit?: number
}

const APRESENTAR_OR = 'ambient.ilike.planta humanizada*,ambient.ilike.isométrica*,ambient.ilike.prancha*,ambient.ilike.moodboard*'

/**
 * Mural: o que o escritório gerou, do mais novo para o mais antigo, nas três
 * tabelas. Cada tabela traz até `limit` linhas depois do cursor; a página é o
 * merge cortado em `limit`, e o próximo cursor é a data da última que entrou.
 */
export async function fetchTeamFeed(
  admin: SupabaseClient,
  workspaceId: string,
  q: FeedQuery,
): Promise<{ items: TeamGeneration[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(q.limit ?? 24, 1), 60)
  const wants = (t: TeamTool) => !q.tool || q.tool === t
  // Builder PostgREST solto: tipado, o select dinâmico das três tabelas estoura
  // o limite de instanciação do TypeScript (mesma saída do lib/history/redact).
  const from = (table: 'renders' | 'edits' | 'vistas', cols: string) =>
    (admin as unknown as { from: (t: string) => any }).from(table).select(cols) // eslint-disable-line @typescript-eslint/no-explicit-any -- builder PostgREST
  const scope = (b: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any -- builder PostgREST
    let x = b.eq('workspace_id', workspaceId)
    if (q.userId) x = x.eq('user_id', q.userId)
    if (q.cursor) x = x.lt('created_at', q.cursor)
    else if (q.to) x = x.lt('created_at', q.to)
    if (q.from) x = x.gte('created_at', q.from)
    return x
  }

  const renderTools: TeamTool[] = ['renderizar', 'ampliar', 'animar', 'apresentar']
  const wantRenders = renderTools.some(wants)

  const [rRes, eRes, vRes] = await Promise.all([
    wantRenders
      ? (() => {
          let b = scope(from('renders', RENDER_COLS))
            .eq('status', 'completed')
            .eq('is_internal_test', false)
          if (q.tool === 'ampliar') b = b.eq('ambient', 'upscale')
          else if (q.tool === 'animar') b = b.eq('ambient', 'video')
          else if (q.tool === 'apresentar') b = b.or(APRESENTAR_OR)
          else if (q.tool === 'renderizar') {
            b = b.not('ambient', 'in', '(upscale,video)')
              .not('ambient', 'ilike', 'planta humanizada%')
              .not('ambient', 'ilike', 'isométrica%')
              .not('ambient', 'ilike', 'prancha%')
              .not('ambient', 'ilike', 'moodboard%')
          }
          return b.order('created_at', { ascending: false }).limit(limit)
        })()
      : Promise.resolve({ data: [] as Row[] }),
    wants('editar')
      ? scope(from('edits', EDIT_COLS)).not('result_image_url', 'is', null)
          .order('created_at', { ascending: false }).limit(limit)
      : Promise.resolve({ data: [] as Row[] }),
    wants('spaces')
      ? scope(from('vistas', VISTA_COLS)).eq('status', 'completed')
          .order('created_at', { ascending: false }).limit(limit)
      : Promise.resolve({ data: [] as Row[] }),
  ])

  const merged = [
    ...((rRes.data ?? []) as Row[]).map(r => ({ t: 'render' as const, r })),
    ...((eRes.data ?? []) as Row[]).map(r => ({ t: 'edit' as const, r })),
    ...((vRes.data ?? []) as Row[]).map(r => ({ t: 'vista' as const, r })),
  ]
    .sort((a, b) => String(b.r.created_at).localeCompare(String(a.r.created_at)))
    .slice(0, limit)

  const [renders, edits, vistas] = await Promise.all([
    renderRowsToItems(admin, merged.filter(m => m.t === 'render').map(m => m.r)),
    editRowsToItems(admin, merged.filter(m => m.t === 'edit').map(m => m.r)),
    vistaRowsToItems(admin, merged.filter(m => m.t === 'vista').map(m => m.r)),
  ])
  const items = [...renders, ...edits, ...vistas]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))

  const fullPage = merged.length === limit
  return { items, nextCursor: fullPage ? items[items.length - 1]?.createdAt ?? null : null }
}

/** Uma geração do workspace, com o autor. null se não existe ou é de outro workspace. */
export async function getGeneration(
  admin: SupabaseClient,
  workspaceId: string,
  kind: GenerationKind,
  id: string,
): Promise<TeamGeneration | null> {
  const table = kind === 'render' ? 'renders' : kind === 'edit' ? 'edits' : 'vistas'
  const cols = kind === 'render' ? RENDER_COLS : kind === 'edit' ? EDIT_COLS : VISTA_COLS
  const { data: raw } = await admin.from(table).select(`${cols}, workspace_id` as string).eq('id', id).maybeSingle()
  const data = raw as unknown as Row | null
  if (!data || data.workspace_id !== workspaceId) return null
  const conv = kind === 'render' ? renderRowsToItems : kind === 'edit' ? editRowsToItems : vistaRowsToItems
  const [item] = await conv(admin, [data])
  return item ?? null
}

/** Grava review_status na geração (a view de uso conta as aprovadas). */
export async function setGenerationReviewStatus(
  admin: SupabaseClient,
  kind: GenerationKind,
  id: string,
  status: 'generated' | 'approved',
): Promise<void> {
  const table = kind === 'render' ? 'renders' : kind === 'edit' ? 'edits' : 'vistas'
  const { error } = await admin.from(table).update({ review_status: status }).eq('id', id)
  if (error) console.warn('[equipe.review_status]', table, error.message)
}

// ── Revisões ────────────────────────────────────────────────────────────────

const REVIEW_COLS = 'id, generation_kind, generation_id, author_id, requested_by, request_note, status, reviewer_id, review_note, created_at, decided_at'

export function rowToReview(r: Row): TeamReview {
  return {
    id: String(r.id),
    kind: r.generation_kind as GenerationKind,
    generationId: String(r.generation_id),
    authorId: String(r.author_id),
    requestedBy: (r.requested_by as string | null) ?? null,
    requestNote: (r.request_note as string | null) ?? null,
    status: isReviewStatus(r.status) ? r.status : 'pending',
    reviewerId: (r.reviewer_id as string | null) ?? null,
    reviewNote: (r.review_note as string | null) ?? null,
    createdAt: String(r.created_at),
    decidedAt: (r.decided_at as string | null) ?? null,
  }
}

async function attachImages(admin: SupabaseClient, workspaceId: string, reviews: TeamReview[]): Promise<ReviewWithImage[]> {
  const byKind = (k: GenerationKind) => reviews.filter(r => r.kind === k).map(r => r.generationId)
  const load = async (k: GenerationKind, ids: string[]): Promise<TeamGeneration[]> => {
    if (!ids.length) return []
    const table = k === 'render' ? 'renders' : k === 'edit' ? 'edits' : 'vistas'
    const cols = k === 'render' ? RENDER_COLS : k === 'edit' ? EDIT_COLS : VISTA_COLS
    const { data } = await admin.from(table).select(cols).eq('workspace_id', workspaceId).in('id', ids)
    const rows = (data ?? []) as unknown as Row[]
    return k === 'render' ? renderRowsToItems(admin, rows) : k === 'edit' ? editRowsToItems(admin, rows) : vistaRowsToItems(admin, rows)
  }
  const [r, e, v] = await Promise.all([
    load('render', byKind('render')), load('edit', byKind('edit')), load('vista', byKind('vista')),
  ])
  const map = new Map([...r, ...e, ...v].map(g => [`${g.kind}:${g.id}`, g]))
  return reviews.map(rv => ({ ...rv, image: map.get(`${rv.kind}:${rv.generationId}`) ?? null }))
}

/** Fila do gestor: rodadas abertas, mais antigas primeiro (quem esperou mais vem antes). */
export async function listPendingReviews(admin: SupabaseClient, workspaceId: string, limit = 24): Promise<ReviewWithImage[]> {
  const { data, error } = await admin
    .from('workspace_reviews').select(REVIEW_COLS)
    .eq('workspace_id', workspaceId).eq('status', 'pending')
    .order('created_at', { ascending: true }).limit(limit)
  if (error) { if (!isMissingRelation(error)) console.warn('[equipe.reviews.pending]', error.message); return [] }
  return attachImages(admin, workspaceId, ((data ?? []) as Row[]).map(rowToReview))
}

/** Rodadas recentes de uma pessoa (o que ela enviou e o que voltou). */
export async function listMyReviews(admin: SupabaseClient, workspaceId: string, userId: string, limit = 12): Promise<ReviewWithImage[]> {
  const { data, error } = await admin
    .from('workspace_reviews').select(REVIEW_COLS)
    .eq('workspace_id', workspaceId).eq('author_id', userId)
    .neq('status', 'cancelled')
    .order('created_at', { ascending: false }).limit(limit)
  if (error) { if (!isMissingRelation(error)) console.warn('[equipe.reviews.mine]', error.message); return [] }
  return attachImages(admin, workspaceId, ((data ?? []) as Row[]).map(rowToReview))
}

/** Rodadas de uma geração, da mais nova para a mais antiga. */
export async function listGenerationReviews(
  admin: SupabaseClient, kind: GenerationKind, id: string,
): Promise<{ reviews: TeamReview[]; available: boolean }> {
  const { data, error } = await admin
    .from('workspace_reviews').select(REVIEW_COLS)
    .eq('generation_kind', kind).eq('generation_id', id)
    .order('created_at', { ascending: false }).limit(10)
  if (error) return { reviews: [], available: !isMissingRelation(error) }
  return { reviews: ((data ?? []) as Row[]).map(rowToReview), available: true }
}

/** Aprovadas no mês corrente (para os números da abertura). */
export async function countApprovedSince(admin: SupabaseClient, workspaceId: string, since: string): Promise<number> {
  const { count, error } = await admin
    .from('workspace_reviews').select('id', { count: 'exact', head: true })
    .eq('workspace_id', workspaceId).eq('status', 'approved').gte('decided_at', since)
  return error ? 0 : count ?? 0
}

// ── Estilos ─────────────────────────────────────────────────────────────────

export async function listStyles(
  admin: SupabaseClient, workspaceId: string,
): Promise<{ styles: TeamStyle[]; available: boolean }> {
  const { data, error } = await admin
    .from('workspace_styles')
    // '*' e não a lista de colunas: banco sem a coluna samples (antes da
    // migration 20261206) segue listando os estilos, só sem materiais.
    .select('*')
    .eq('workspace_id', workspaceId)
    .order('is_default', { ascending: false })
    .order('created_at', { ascending: true })
  if (error) {
    if (!isMissingRelation(error)) console.warn('[equipe.styles]', error.message)
    return { styles: [], available: !isMissingRelation(error) }
  }
  // Estilo salvo com o Quasar 3.0 aponta para o Quasar 3.5 com a chave ligada
  // (e volta, desligada): sem isto ele cairia no motor padrão, sem aviso.
  const quasar35On = quasar35FlagOn()
  const styles = ((data ?? []) as Row[]).map(rowToStyle)
    .map(s => (s.engine ? { ...s, engine: render3ShownEngine(s.engine, quasar35On) } : s))
  return { styles, available: true }
}

/**
 * Fotos de material que esta pessoa pode usar no Renderizar 3.0 sem ser dona
 * do arquivo: as dos estilos da equipe dela (Pro em diante). Vazio fora de
 * equipe ou abaixo do Pro.
 */
export async function teamMaterialUrls(admin: SupabaseClient, userId: string): Promise<Set<string>> {
  const ctx = await getTeamContext(admin, userId)
  if (!ctx?.teamEnabled) return new Set()
  const { styles } = await listStyles(admin, ctx.ws.workspaceId)
  return new Set(styles.flatMap(s => s.materials.map(m => m.url)))
}

/**
 * Quem salva um estilo só põe nele fotos que ELE enviou (pasta dele no bucket)
 * ou que o estilo já tinha (um admin editando o estilo que o dono montou).
 * Impede apontar o estilo para o arquivo de outra pessoa.
 */
export function foreignMaterial(materials: TeamMaterial[], userId: string, keep: ReadonlySet<string>): boolean {
  return materials.some(m => !keep.has(m.url) && !isOwnMaterialUrl(m.url, userId))
}

// ── Consumo ─────────────────────────────────────────────────────────────────

export async function listUsage(
  admin: SupabaseClient, workspaceId: string, months: string[],
): Promise<{ rows: UsageRow[]; available: boolean }> {
  if (!months.length) return { rows: [], available: true }
  const { data, error } = await admin
    .from('workspace_usage_monthly')
    .select('user_id, month, tool, images, nodes')
    .eq('workspace_id', workspaceId)
    .gte('month', months[0])
    .lte('month', months[months.length - 1])
  if (error) {
    if (!isMissingRelation(error)) console.warn('[equipe.usage]', error.message)
    return { rows: [], available: false }
  }
  return { rows: (data ?? []) as UsageRow[], available: true }
}
