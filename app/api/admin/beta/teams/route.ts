// /api/admin/beta/teams — o dono ativa uma equipe inteira no check-in do projeto.
//
//   POST  { email, cadenceDays?, note? }              ativa (ou reativa) o escritório de quem tem esse e-mail
//   PATCH { workspaceId, active?, cadenceDays? }      desativa, reativa ou muda o ritmo
//
// Basta o e-mail de qualquer membro: a equipe é o escritório ativo dessa pessoa.
// Todo membro ativo vê as fichas, inclusive quem entrar depois. Conta sozinha
// (workspace individual) não vira equipe: ative a pessoa em /testers.
// Só staff (404 para os outros).

import { NextRequest, NextResponse } from 'next/server'
import { staffOr404 } from '@/lib/marketing/api'
import { getActiveWorkspace } from '@/lib/workspaces/context'
import { DEFAULT_CADENCE_DAYS } from '@/lib/beta-feedback/access'
import {
  EMAIL_RE, PRIVATE, UUID_RE, fail, findProfileByEmail, readCadence, readJson, readNote,
} from '@/lib/beta-feedback/admin-api'

export async function POST(req: NextRequest) {
  const gate = await staffOr404()
  if (!gate.ok) return gate.res
  const body = await readJson(req)
  if (!body) return fail('Pedido inválido.', 400)

  const email = String(body.email ?? '').trim().toLowerCase()
  if (!EMAIL_RE.test(email)) return fail('E-mail inválido.', 400)
  const cadence = readCadence(body.cadenceDays)
  if (cadence === null) return fail('Ritmo inválido: 7 ou 14 dias.', 400)

  const { admin, user } = gate.ctx
  try {
    const profile = await findProfileByEmail(admin, email)
    if (!profile) return fail('Nenhuma conta com esse e-mail.', 404)
    const workspace = await getActiveWorkspace(admin, profile.id)
    if (!workspace || workspace.type !== 'office') {
      return fail('Essa conta não está numa equipe. Para ela sozinha, use "Ativar pessoa".', 400)
    }

    const { error } = await admin.from('beta_teams').upsert({
      workspace_id: workspace.workspaceId,
      note: readNote(body.note),
      cadence_days: cadence ?? DEFAULT_CADENCE_DAYS,
      invited_by: user.id,
      invited_at: new Date().toISOString(),
      revoked_at: null,
    }, { onConflict: 'workspace_id' })
    if (error) throw error
    return NextResponse.json({ workspaceId: workspace.workspaceId, name: workspace.name }, { headers: PRIVATE })
  } catch (error) {
    console.error('[POST admin beta teams]', error)
    return fail('Não foi possível ativar agora.', 500)
  }
}

export async function PATCH(req: NextRequest) {
  const gate = await staffOr404()
  if (!gate.ok) return gate.res
  const body = await readJson(req)
  if (!body) return fail('Pedido inválido.', 400)

  const workspaceId = String(body.workspaceId ?? '')
  const cadence = readCadence(body.cadenceDays)
  const active = body.active
  if (!UUID_RE.test(workspaceId) || cadence === null || (active !== undefined && typeof active !== 'boolean')) return fail('Pedido inválido.', 400)
  if (active === undefined && cadence === undefined) return fail('Nada para mudar.', 400)

  const patch: Record<string, unknown> = {}
  if (typeof active === 'boolean') patch.revoked_at = active ? null : new Date().toISOString()
  if (cadence !== undefined) patch.cadence_days = cadence

  try {
    const { data, error } = await gate.ctx.admin.from('beta_teams').update(patch).eq('workspace_id', workspaceId).select('workspace_id')
    if (error) throw error
    if (!data?.length) return fail('Essa equipe não está no grupo beta.', 404)
    return NextResponse.json({ workspaceId, ...(typeof active === 'boolean' ? { active } : {}), ...(cadence ? { cadenceDays: cadence } : {}) }, { headers: PRIVATE })
  } catch (error) {
    console.error('[PATCH admin beta teams]', error)
    return fail('Não foi possível mudar agora.', 500)
  }
}
