// /api/workspaces/styles/[id] — dono/admin edita ou apaga um estilo da equipe.
//   PATCH { name, light, fixtures, engine, sceneText, materials? } → edita
//   PATCH { isDefault: true | false }                   → vira (ou deixa de ser) o padrão
//   DELETE                                              → apaga

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { foreignMaterial, getTeamContext } from '@/lib/equipe/server'
import { parseStyleInput, rowToStyle, styleToRow } from '@/lib/equipe/styles'
import { UUID_RE } from '@/lib/history/filters'

async function managerContext(id: string) {
  if (!UUID_RE.test(id)) return { error: NextResponse.json({ error: 'Estilo inválido.' }, { status: 400 }) }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: NextResponse.json({ error: 'Não autorizado' }, { status: 401 }) }
  const admin = createAdminClient()
  const ctx = await getTeamContext(admin, user.id)
  if (!ctx?.teamEnabled || !ctx.isManager) {
    return { error: NextResponse.json({ error: 'Só o dono ou um admin mexe nos estilos.' }, { status: 403 }) }
  }
  return { admin, ctx, userId: user.id }
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  const m = await managerContext(id)
  if ('error' in m) return m.error
  const { admin, ctx, userId } = m
  const body = await req.json().catch(() => ({} as Record<string, unknown>))

  // Só o padrão.
  if (Object.keys(body).length === 1 && typeof body.isDefault === 'boolean') {
    if (body.isDefault) {
      await admin.from('workspace_styles').update({ is_default: false })
        .eq('workspace_id', ctx.ws.workspaceId).eq('is_default', true).neq('id', id)
    }
    const { data, error } = await admin.from('workspace_styles')
      .update({ is_default: body.isDefault, updated_at: new Date().toISOString() })
      .eq('id', id).eq('workspace_id', ctx.ws.workspaceId)
      .select('*').maybeSingle()
    if (error) return NextResponse.json({ error: 'Não foi possível salvar.' }, { status: 500 })
    if (!data) return NextResponse.json({ error: 'Estilo não encontrado.' }, { status: 404 })
    return NextResponse.json({ style: rowToStyle(data) })
  }

  const parsed = parseStyleInput(body)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  // Fotos que o estilo já tinha continuam valendo (admin editando o estilo do
  // dono); foto nova só da pasta de quem está salvando.
  const { data: current } = await admin.from('workspace_styles')
    .select('*').eq('id', id).eq('workspace_id', ctx.ws.workspaceId).maybeSingle()
  if (!current) return NextResponse.json({ error: 'Estilo não encontrado.' }, { status: 404 })
  const keep = new Set(rowToStyle(current).materials.map(m => m.url))
  if (foreignMaterial(parsed.value.materials, userId, keep)) {
    return NextResponse.json({ error: 'Material inválido. Envie a amostra de novo.' }, { status: 400 })
  }
  const { data, error } = await admin.from('workspace_styles')
    .update({ ...styleToRow(parsed.value, { clearMaterials: keep.size > 0 }), updated_at: new Date().toISOString() })
    .eq('id', id).eq('workspace_id', ctx.ws.workspaceId)
    .select('*').maybeSingle()
  if (error) return NextResponse.json({ error: 'Não foi possível salvar.' }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'Estilo não encontrado.' }, { status: 404 })
  return NextResponse.json({ style: rowToStyle(data) })
}

export async function DELETE(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  const m = await managerContext(id)
  if ('error' in m) return m.error
  const { error } = await m.admin.from('workspace_styles').delete()
    .eq('id', id).eq('workspace_id', m.ctx.ws.workspaceId)
  if (error) return NextResponse.json({ error: 'Não foi possível apagar.' }, { status: 500 })
  return NextResponse.json({ ok: true })
}
