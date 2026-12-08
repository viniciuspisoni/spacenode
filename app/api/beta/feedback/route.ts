// POST /api/beta/feedback — grava uma ficha do grupo beta.
//
// Só para quem está ativo em beta_testers ou é da equipe interna (o envio da
// equipe entra marcado como interno e fica fora dos números do painel). A ficha
// é validada de novo aqui contra lib/beta-feedback/form.ts; o navegador não decide.

import { NextRequest, NextResponse } from 'next/server'
import { getRequestUser } from '@/lib/auth/request-user'
import { createAdminClient } from '@/lib/supabase/admin'
import { rateLimit } from '@/lib/rate-limit'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { getBetaFeedbackAccess } from '@/lib/beta-feedback/access'
import { BETA_FEEDBACK_VERSION } from '@/lib/beta-feedback/form'
import { parseBetaFeedback } from '@/lib/beta-feedback/parse'

const PRIVATE = { 'Cache-Control': 'private, no-store' }
const MAX_BODY = 24_000
const DAY_MS = 24 * 60 * 60 * 1000

const fail = (error: string, status: number, field?: string) =>
  NextResponse.json(field ? { error, field } : { error }, { status, headers: PRIVATE })

// Retrato da conta no envio: ajuda a ler a resposta (quem paga, quem usa muito).
// Falhar aqui não impede o envio.
async function accountContext(admin: ReturnType<typeof createAdminClient>, userId: string) {
  try {
    const since = new Date(Date.now() - 30 * DAY_MS).toISOString()
    const [balance, total, recent] = await Promise.all([
      getPayerBalance(admin, userId),
      admin.from('renders').select('*', { count: 'exact', head: true }).eq('user_id', userId).eq('status', 'completed'),
      admin.from('renders').select('*', { count: 'exact', head: true }).eq('user_id', userId).eq('status', 'completed').gte('created_at', since),
    ])
    return { plan: balance.planId ?? 'free', renders_total: total.count ?? 0, renders_30d: recent.count ?? 0 }
  } catch {
    return {}
  }
}

export async function POST(req: NextRequest) {
  if (req.headers.get('origin') !== new URL(req.url).origin) return fail('Origem não permitida', 403)
  if (!req.headers.get('content-type')?.startsWith('application/json')) return fail('Formato inválido', 415)

  const raw = await req.text()
  if (raw.length > MAX_BODY) return fail('A ficha ficou grande demais. Encurte os textos.', 413)
  let body: unknown
  try { body = JSON.parse(raw) } catch { return fail('Ficha inválida.', 400) }

  const { user } = await getRequestUser(req)
  if (!user) return fail('Entre na sua conta para enviar.', 401)

  try {
    const admin = createAdminClient()
    const access = await getBetaFeedbackAccess(admin, user)
    if (!access.allowed) return fail('Não disponível', 404)

    const parsed = parseBetaFeedback(body)
    if (!parsed.ok) return fail(parsed.error, 400, parsed.field)

    const limit = await rateLimit(admin, `beta-feedback:${user.id}`, 5, 3600)
    if (!limit.allowed) return fail('Você já enviou algumas fichas agora há pouco. Tente de novo mais tarde.', 429)

    const { data, error } = await admin.from('beta_feedback').insert({
      user_id: user.id,
      form_version: BETA_FEEDBACK_VERSION,
      answers: parsed.answers,
      context: await accountContext(admin, user.id),
      // Equipe SpaceNode testando a ficha: fora dos números, mesmo se ativada no grupo.
      internal: access.staff,
    }).select('id, created_at').single()
    if (error) throw error

    return NextResponse.json({ id: data.id, createdAt: data.created_at }, { status: 201, headers: PRIVATE })
  } catch (error) {
    console.error('[POST beta feedback]', error)
    return fail('Não foi possível enviar agora. Suas respostas continuam salvas nesta tela.', 500)
  }
}
