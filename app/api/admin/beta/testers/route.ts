// /api/admin/beta/testers — o dono ativa e desativa pessoas no grupo beta.
//
//   POST  { email, note?, cadenceDays? }          ativa (ou reativa) a conta com esse e-mail
//   PATCH { userId, active?, cadenceDays? }       desativa (revoked_at), reativa ou muda o ritmo
//
// Só staff (404 para os outros, como todo /api/admin). A pessoa precisa já ter
// conta: as fichas moram dentro do app. cadenceDays: 7 ou 14 (o check-in do projeto).

import { NextRequest, NextResponse } from 'next/server'
import { staffOr404 } from '@/lib/marketing/api'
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
    if (!profile) return fail('Nenhuma conta com esse e-mail. A pessoa precisa se cadastrar antes.', 404)

    const { error } = await admin.from('beta_testers').upsert({
      user_id: profile.id,
      note: readNote(body.note),
      cadence_days: cadence ?? DEFAULT_CADENCE_DAYS,
      invited_by: user.id,
      invited_at: new Date().toISOString(),
      revoked_at: null,
    }, { onConflict: 'user_id' })
    if (error) throw error
    return NextResponse.json({ userId: profile.id, name: profile.full_name ?? null, email: profile.email }, { headers: PRIVATE })
  } catch (error) {
    console.error('[POST admin beta testers]', error)
    return fail('Não foi possível ativar agora.', 500)
  }
}

export async function PATCH(req: NextRequest) {
  const gate = await staffOr404()
  if (!gate.ok) return gate.res
  const body = await readJson(req)
  if (!body) return fail('Pedido inválido.', 400)

  const userId = String(body.userId ?? '')
  const cadence = readCadence(body.cadenceDays)
  const active = body.active
  if (!UUID_RE.test(userId) || cadence === null || (active !== undefined && typeof active !== 'boolean')) return fail('Pedido inválido.', 400)
  if (active === undefined && cadence === undefined) return fail('Nada para mudar.', 400)

  const patch: Record<string, unknown> = {}
  if (typeof active === 'boolean') patch.revoked_at = active ? null : new Date().toISOString()
  if (cadence !== undefined) patch.cadence_days = cadence

  try {
    const { data, error } = await gate.ctx.admin.from('beta_testers').update(patch).eq('user_id', userId).select('user_id')
    if (error) throw error
    if (!data?.length) return fail('Essa pessoa não está no grupo beta.', 404)
    return NextResponse.json({ userId, ...(typeof active === 'boolean' ? { active } : {}), ...(cadence ? { cadenceDays: cadence } : {}) }, { headers: PRIVATE })
  } catch (error) {
    console.error('[PATCH admin beta testers]', error)
    return fail('Não foi possível mudar agora.', 500)
  }
}
