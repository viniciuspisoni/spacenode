// POST /api/workspaces/invites/accept — o usuário logado aceita um convite.
//
// O aceite roda na função SECURITY DEFINER accept_workspace_invite, que valida o
// token/email/expiração e move o usuário pro workspace (respeitando 1-ativo-por-
// pessoa). Passamos SEMPRE o user.id da sessão (nunca confiamos no cliente).

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getSeatLimit } from '@/lib/plans'

const ERROR_MAP: Record<string, string> = {
  invite_not_found:      'Convite não encontrado.',
  invite_not_pending:    'Este convite já foi usado ou cancelado.',
  invite_expired:        'Este convite expirou.',
  invite_email_mismatch: 'Este convite é para outro email.',
}

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const body = await req.json().catch(() => ({} as Record<string, unknown>))
  const token = String(body.token ?? '')
  if (!token) return NextResponse.json({ error: 'Convite inválido.' }, { status: 400 })

  const admin = createAdminClient()

  // Reconfere o assento na hora do aceite (defesa contra corrida: dois convites
  // aceitos ao mesmo tempo não devem furar o limite combinado no envio).
  const { data: pendingInvite } = await admin
    .from('workspace_invites').select('workspace_id').eq('token', token).eq('status', 'pending').maybeSingle()
  if (pendingInvite) {
    const { data: ws } = await admin.from('workspaces').select('owner_id').eq('id', pendingInvite.workspace_id).maybeSingle()
    if (ws) {
      const { data: ownerProf } = await admin.from('profiles').select('plan').eq('id', ws.owner_id).maybeSingle()
      const { count: activeCount } = await admin.from('workspace_members').select('user_id', { count: 'exact', head: true })
        .eq('workspace_id', pendingInvite.workspace_id).eq('status', 'active')
      if ((activeCount ?? 0) >= getSeatLimit(ownerProf?.plan)) {
        return NextResponse.json({ error: 'A equipe já está no limite de assentos do plano. Peça para o dono liberar um assento.' }, { status: 403 })
      }
    }
  }

  const { data, error } = await admin.rpc('accept_workspace_invite', { p_token: token, p_user: user.id })
  if (error) {
    const key = Object.keys(ERROR_MAP).find((k) => (error.message ?? '').includes(k))
    return NextResponse.json({ error: key ? ERROR_MAP[key] : 'Não foi possível aceitar o convite.' }, { status: 400 })
  }

  return NextResponse.json({ ok: true, ...(data as Record<string, unknown>) })
}
