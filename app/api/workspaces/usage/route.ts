// GET /api/workspaces/usage?mes=AAAA-MM — CSV do consumo do mês (dono e admins).
//
// Uma linha por geração: data, pessoa, ferramenta, descrição, nodes e a pasta
// do Histórico (é por ela que o escritório repassa o custo ao cliente de cada
// projeto). Ponto e vírgula + BOM: abre direto em colunas no Excel em português.

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getTeamContext, listMembers } from '@/lib/equipe/server'
import { TEAM_TOOL_LABELS, toolOfGeneration } from '@/lib/equipe/tools'
import { brtDateTime, isMonthKey, monthBounds, toCsv } from '@/lib/equipe/usage'
import { renderCardLabels } from '@/lib/history/card-labels'
import { sanitizeRenderListRow } from '@/lib/history/redact'
import type { RenderItem } from '@/lib/history/list-types'

export const dynamic = 'force-dynamic'

const PAGE = 1000
const MAX_PAGES = 20

type Row = Record<string, unknown>

async function allRows(fetchPage: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>): Promise<Row[]> {
  const out: Row[] = []
  for (let i = 0; i < MAX_PAGES; i++) {
    const { data, error } = await fetchPage(i * PAGE, i * PAGE + PAGE - 1)
    if (error || !data) break
    out.push(...(data as Row[]))
    if (data.length < PAGE) break
  }
  return out
}

export async function GET(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const admin = createAdminClient()
  const ctx = await getTeamContext(admin, user.id)
  if (!ctx?.teamEnabled || !ctx.isManager) return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 })

  const month = req.nextUrl.searchParams.get('mes') ?? ''
  if (!isMonthKey(month)) return NextResponse.json({ error: 'Mês inválido.' }, { status: 400 })
  const { from, to } = monthBounds(month)
  const wsId = ctx.ws.workspaceId

  const [members, renders, edits, vistas] = await Promise.all([
    listMembers(admin, wsId),
    allRows((a, b) => admin.from('renders')
      .select('id, user_id, ambient, style, lighting, engine, resolution, nodes_charged, cost_credits, folder_id, created_at')
      .eq('workspace_id', wsId).eq('status', 'completed').eq('is_internal_test', false)
      .gte('created_at', from).lt('created_at', to)
      .order('created_at', { ascending: true }).range(a, b)),
    allRows((a, b) => admin.from('edits')
      .select('id, user_id, nodes_cost, created_at')
      .eq('workspace_id', wsId).gte('created_at', from).lt('created_at', to)
      .order('created_at', { ascending: true }).range(a, b)),
    allRows((a, b) => admin.from('vistas')
      .select('id, user_id, nodes_cost, status, created_at')
      .eq('workspace_id', wsId).neq('status', 'failed').gte('created_at', from).lt('created_at', to)
      .order('created_at', { ascending: true }).range(a, b)),
  ])

  // Ex-membros saem com o nome que dá para achar (ou "ex-membro").
  const people = new Map(members.map(m => [m.userId, m]))
  const folderIds = [...new Set(renders.map(r => r.folder_id).filter((v): v is string => typeof v === 'string'))]
  const folders = new Map<string, string>()
  for (let i = 0; i < folderIds.length; i += 200) {
    const { data } = await admin.from('render_folders').select('id, name').in('id', folderIds.slice(i, i + 200))
    for (const f of data ?? []) folders.set(f.id as string, f.name as string)
  }

  type Line = { at: string; userId: string; tool: string; desc: string; nodes: number; folder: string }
  const lines: Line[] = [
    ...renders.map((raw) => {
      const r = sanitizeRenderListRow(raw)
      const labels = renderCardLabels(r as unknown as RenderItem)
      return {
        at: String(r.created_at), userId: String(r.user_id),
        tool: TEAM_TOOL_LABELS[toolOfGeneration('render', r.ambient as string | null)],
        desc: [labels.title, labels.sub].filter(Boolean).join(' · '),
        nodes: labels.nodes,
        folder: typeof r.folder_id === 'string' ? folders.get(r.folder_id) ?? '' : '',
      }
    }),
    ...edits.map(e => ({ at: String(e.created_at), userId: String(e.user_id), tool: 'Editar', desc: 'Edição', nodes: Number(e.nodes_cost ?? 0), folder: '' })),
    ...vistas.map(v => ({ at: String(v.created_at), userId: String(v.user_id), tool: 'Spaces', desc: 'Vista', nodes: Number(v.nodes_cost ?? 0), folder: '' })),
  ].sort((a, b) => a.at.localeCompare(b.at))

  const total = lines.reduce((s, l) => s + l.nodes, 0)
  const csv = toCsv([
    ['Data', 'Pessoa', 'Email', 'Ferramenta', 'Descrição', 'Nodes', 'Pasta'],
    ...lines.map(l => {
      const p = people.get(l.userId)
      return [brtDateTime(l.at), p?.name ?? 'ex-membro', p?.email ?? '', l.tool, l.desc, l.nodes, l.folder]
    }),
    [],
    ['Total', '', '', '', `${lines.length} gerações`, total, ''],
  ])

  const slug = ctx.ws.name.normalize('NFD').replace(/[\u0300-\u036F]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'equipe'
  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="spacenode-${slug}-${month}.csv"`,
      'Cache-Control': 'no-store',
    },
  })
}
