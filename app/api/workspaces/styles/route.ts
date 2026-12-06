// /api/workspaces/styles — estilos da equipe para o Renderizar 3.0.
//   GET  → lista (qualquer pessoa da equipe, Pro em diante)
//   POST { name, light, fixtures, engine, sceneText, materials?, isDefault? } → cria (dono/admin)

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { foreignMaterial, getTeamContext, isMissingRelation, listStyles } from '@/lib/equipe/server'
import { MAX_TEAM_STYLES, parseStyleInput, rowToStyle, styleToRow } from '@/lib/equipe/styles'

export const dynamic = 'force-dynamic'

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const admin = createAdminClient()
  const ctx = await getTeamContext(admin, user.id)
  if (!ctx?.teamEnabled) return NextResponse.json({ styles: [] })
  const { styles } = await listStyles(admin, ctx.ws.workspaceId)
  return NextResponse.json({ styles })
}

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const admin = createAdminClient()
  const ctx = await getTeamContext(admin, user.id)
  if (!ctx?.teamEnabled || !ctx.isManager) {
    return NextResponse.json({ error: 'Só o dono ou um admin cria estilos.' }, { status: 403 })
  }

  const parsed = parseStyleInput(await req.json().catch(() => null))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  if (foreignMaterial(parsed.value.materials, user.id, new Set())) {
    return NextResponse.json({ error: 'Material inválido. Envie a amostra de novo.' }, { status: 400 })
  }

  const { count, error: countErr } = await admin.from('workspace_styles')
    .select('id', { count: 'exact', head: true }).eq('workspace_id', ctx.ws.workspaceId)
  if (countErr) {
    return NextResponse.json({ error: isMissingRelation(countErr) ? 'Estilos ainda não estão disponíveis.' : 'Não foi possível salvar.' }, { status: isMissingRelation(countErr) ? 503 : 500 })
  }
  if ((count ?? 0) >= MAX_TEAM_STYLES) {
    return NextResponse.json({ error: `Até ${MAX_TEAM_STYLES} estilos por equipe. Apague um para criar outro.` }, { status: 409 })
  }

  // O primeiro estilo já nasce padrão: com um só, não há o que escolher.
  const makeDefault = parsed.value.isDefault || (count ?? 0) === 0
  if (makeDefault) {
    await admin.from('workspace_styles').update({ is_default: false })
      .eq('workspace_id', ctx.ws.workspaceId).eq('is_default', true)
  }
  const { data, error } = await admin.from('workspace_styles')
    .insert({ ...styleToRow(parsed.value), workspace_id: ctx.ws.workspaceId, is_default: makeDefault, created_by: user.id })
    .select('*')
    .single()
  if (error || !data) {
    console.error('[styles.create]', error?.message)
    return NextResponse.json({ error: 'Não foi possível salvar o estilo.' }, { status: 500 })
  }
  return NextResponse.json({ style: rowToStyle(data) })
}
