// /api/admin/beta/testers — o dono ativa e desativa quem vê a ficha beta.
//
//   POST  { email, note? }        ativa (ou reativa) a conta com esse e-mail
//   PATCH { userId, active }      desativa (revoked_at) ou reativa
//
// Só staff (404 para os outros, como todo /api/admin). A pessoa precisa já ter
// conta: a ficha mora dentro do app.

import { NextRequest, NextResponse } from 'next/server'
import { staffOr404 } from '@/lib/marketing/api'

const PRIVATE = { 'Cache-Control': 'private, no-store' }
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const fail = (error: string, status: number) => NextResponse.json({ error }, { status, headers: PRIVATE })

async function readJson(req: NextRequest): Promise<Record<string, unknown> | null> {
  if (req.headers.get('origin') !== new URL(req.url).origin) return null
  if (!req.headers.get('content-type')?.startsWith('application/json')) return null
  const raw = await req.text()
  if (raw.length > 2000) return null
  try {
    const body = JSON.parse(raw)
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null
  } catch {
    return null
  }
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, m => `\\${m}`)

export async function POST(req: NextRequest) {
  const gate = await staffOr404()
  if (!gate.ok) return gate.res
  const body = await readJson(req)
  if (!body) return fail('Pedido inválido.', 400)

  const email = String(body.email ?? '').trim().toLowerCase()
  if (!EMAIL_RE.test(email)) return fail('E-mail inválido.', 400)
  const note = String(body.note ?? '').trim().slice(0, 200) || null

  const { admin, user } = gate.ctx
  try {
    // O e-mail do perfil pode ter vindo com maiúsculas do login do Google.
    let { data: profile } = await admin.from('profiles').select('id, email, full_name').eq('email', email).maybeSingle()
    if (!profile) {
      ({ data: profile } = await admin.from('profiles').select('id, email, full_name').ilike('email', escapeLike(email)).limit(1).maybeSingle())
    }
    if (!profile) return fail('Nenhuma conta com esse e-mail. A pessoa precisa se cadastrar antes.', 404)

    const { error } = await admin.from('beta_testers').upsert({
      user_id: profile.id,
      note,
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
  if (!UUID_RE.test(userId) || typeof body.active !== 'boolean') return fail('Pedido inválido.', 400)

  try {
    const { data, error } = await gate.ctx.admin.from('beta_testers')
      .update({ revoked_at: body.active ? null : new Date().toISOString() })
      .eq('user_id', userId)
      .select('user_id')
    if (error) throw error
    if (!data?.length) return fail('Essa pessoa não está no grupo beta.', 404)
    return NextResponse.json({ userId, active: body.active }, { headers: PRIVATE })
  } catch (error) {
    console.error('[PATCH admin beta testers]', error)
    return fail('Não foi possível mudar agora.', 500)
  }
}
