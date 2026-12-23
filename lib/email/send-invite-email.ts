// Envio do email de convite via Resend (HTTP direto, sem SDK).
//
// Degrada com elegância: se RESEND_API_KEY não estiver setada, retorna
// { sent:false } e o fluxo segue no modo "link" (o convite continua válido e o
// link é mostrado pra envio manual). Por isso é seguro fazer deploy disto mesmo
// ANTES de configurar o provedor.
//
// Env vars:
//   RESEND_API_KEY  — chave da conta Resend (obrigatória pra enviar de verdade)
//   RESEND_FROM     — remetente verificado, ex: "SpaceNode <equipe@seudominio.com>"
//                     Sem domínio verificado, o padrão "onboarding@resend.dev" só
//                     entrega para o email DONO da conta Resend (modo de teste).

import { escapeHtml, renderEmail, strong } from './layout'

interface SendInviteArgs {
  to:            string
  inviteUrl:     string
  workspaceName: string
  role:          'admin' | 'member'
}

/** Assunto e HTML do convite, no layout único dos emails (lib/email/layout.ts). */
export function buildInviteEmail(args: Omit<SendInviteArgs, 'to'>): { subject: string; html: string } {
  const roleLabel = args.role === 'admin' ? 'administrador' : 'membro'
  // Nome da equipe é controlado pelo usuário: escapado antes de entrar no HTML.
  const ws = escapeHtml(args.workspaceName)
  const url = escapeHtml(args.inviteUrl)
  const subject = `Convite para ${args.workspaceName} na SpaceNode`

  const html = renderEmail({
    subject: escapeHtml(subject),
    preheader: `Entre na equipe ${ws} na SpaceNode.`,
    eyebrow: 'Equipe',
    title: `Convite para ${ws}.`,
    titleMute: 'A equipe já está na SpaceNode.',
    lead: `Você recebeu um convite para entrar em ${strong(ws)} na SpaceNode como ${strong(roleLabel)}.`,
    action: { label: 'Aceitar convite', href: url },
    fallbackUrl: url,
    note: 'Só o email que recebeu o convite consegue aceitar.',
  })

  return { subject, html }
}

export async function sendInviteEmail(args: SendInviteArgs): Promise<{ sent: boolean; reason?: string }> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) return { sent: false, reason: 'no_api_key' }

  const from = process.env.RESEND_FROM || 'SpaceNode <onboarding@resend.dev>'
  const { subject, html } = buildInviteEmail(args)

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method:  'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body:    JSON.stringify({
        from,
        to:      [args.to],
        subject,
        html,
      }),
    })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      console.error('[sendInviteEmail] Resend', res.status, text)
      return { sent: false, reason: `resend_${res.status}` }
    }
    return { sent: true }
  } catch (e) {
    console.error('[sendInviteEmail]', e)
    return { sent: false, reason: 'exception' }
  }
}
