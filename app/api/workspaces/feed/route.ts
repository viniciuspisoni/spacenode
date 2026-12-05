// GET /api/workspaces/feed — mural da Equipe (dono e admins, Pro em diante).
//   ?pessoa=<userId>  só uma pessoa (tem que ser membro ativo)
//   ?ferramenta=<renderizar|editar|ampliar|animar|apresentar|spaces>
//   ?periodo=<7d|30d|mes|tudo>
//   ?cursor=<ISO>     created_at da última imagem da página anterior

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchTeamFeed, getTeamContext } from '@/lib/equipe/server'
import { isTeamTool } from '@/lib/equipe/tools'
import { feedPeriodFrom, isFeedPeriod } from '@/lib/equipe/usage'
import { UUID_RE, isIsoInstant } from '@/lib/history/filters'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const admin = createAdminClient()
  const ctx = await getTeamContext(admin, user.id)
  if (!ctx?.teamEnabled || !ctx.isManager) {
    return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 })
  }

  const p = req.nextUrl.searchParams
  const pessoa = p.get('pessoa')
  if (pessoa && !UUID_RE.test(pessoa)) return NextResponse.json({ error: 'Pessoa inválida.' }, { status: 400 })
  if (pessoa) {
    const { data: member } = await admin.from('workspace_members').select('user_id')
      .eq('workspace_id', ctx.ws.workspaceId).eq('user_id', pessoa).eq('status', 'active').maybeSingle()
    if (!member) return NextResponse.json({ error: 'Pessoa não está na equipe.' }, { status: 404 })
  }
  const tool = p.get('ferramenta')
  const periodo = p.get('periodo') ?? 'tudo'
  const cursor = p.get('cursor')
  if (tool && !isTeamTool(tool)) return NextResponse.json({ error: 'Ferramenta inválida.' }, { status: 400 })
  if (!isFeedPeriod(periodo)) return NextResponse.json({ error: 'Período inválido.' }, { status: 400 })
  if (cursor && !isIsoInstant(cursor)) return NextResponse.json({ error: 'Cursor inválido.' }, { status: 400 })

  const page = await fetchTeamFeed(admin, ctx.ws.workspaceId, {
    userId: pessoa,
    tool: tool && isTeamTool(tool) ? tool : null,
    from: feedPeriodFrom(periodo),
    cursor,
    limit: 24,
  })
  return NextResponse.json(page)
}
