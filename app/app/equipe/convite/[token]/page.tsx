// /app/equipe/convite/[token] — aceite de convite, no visual da Equipe 3.0.
//
// Lê o convite e decide o estado; a tela fica em InviteView. O botão só
// aparece se o email da sessão for o do convite. Fica sob /app, então o proxy
// já garante que a pessoa esteja logada. Convite na conta errada: "Sair e
// entrar com outra conta" volta para cá depois do login (?next=).

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import InviteView from './InviteView'

export const dynamic = 'force-dynamic'

// Server Component roda 1x por request, então comparar com o "agora" é correto.
// Isolado numa função pura de módulo p/ não disparar a regra react-hooks/purity.
function isExpired(iso: string): boolean {
  return new Date(iso).getTime() <= Date.now()
}

function dayMonth(iso: string): string {
  return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', timeZone: 'America/Sao_Paulo' }).format(new Date(iso))
}

export default async function ConvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const here = `/app/equipe/convite/${token}`
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/login?next=${encodeURIComponent(here)}`)

  const admin = createAdminClient()
  const { data: invite } = await admin
    .from('workspace_invites')
    .select('email, role, status, expires_at, invited_by, workspace:workspaces!inner ( name )')
    .eq('token', token)
    .maybeSingle()

  if (!invite) return <InviteView state={{ kind: 'missing' }} />
  const wsName = (invite as unknown as { workspace?: { name: string } }).workspace?.name?.trim() || 'o escritório'

  if (invite.status !== 'pending' || isExpired(invite.expires_at as string)) {
    const why = invite.status === 'accepted' ? 'accepted' : invite.status === 'revoked' ? 'revoked' : 'expired'
    return <InviteView state={{ kind: 'closed', wsName, why }} />
  }

  const userEmail = user.email ?? ''
  if (!userEmail || userEmail.toLowerCase() !== String(invite.email).toLowerCase()) {
    return <InviteView state={{ kind: 'wrong-account', wsName, inviteEmail: String(invite.email), userEmail, next: here }} />
  }

  const { data: inviter } = await admin
    .from('profiles')
    .select('full_name')
    .eq('id', invite.invited_by as string)
    .maybeSingle()

  return (
    <InviteView state={{
      kind: 'open',
      wsName,
      role: invite.role === 'admin' ? 'admin' : 'member',
      inviterName: inviter?.full_name?.trim() || null,
      expiresLabel: dayMonth(invite.expires_at as string),
      token,
    }} />
  )
}
