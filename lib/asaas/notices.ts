// Envio de um rascunho da régua de cobrança, depois que o dono aprovou em
// /admin/cobranca. Nada aqui é chamado pelo webhook nem pelo cron: mensagem a
// cliente só sai pelo clique do dono.
//
// Resend por HTTP, como o convite de workspace (lib/email/send-invite-email.ts).
// Sem RESEND_API_KEY, não envia: o dono pode mandar por conta própria e marcar
// como enviado.

import 'server-only'

export interface NoticeEmail {
  to:      string
  subject: string
  body:    string
}

function escapeHtml(s: string): string {
  const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  return s.replace(/[&<>"']/g, (c) => map[c])
}

/** Texto puro → HTML simples: parágrafos, quebras de linha e links. */
export function noticeHtml(body: string): string {
  const paragraphs = body.trim().split(/\n{2,}/).map((p) => {
    const safe = escapeHtml(p)
      .replace(/(https:\/\/[^\s<]+)/g, '<a href="$1" style="color:#151618;">$1</a>')
      .replace(/\n/g, '<br>')
    return `<p style="margin:0 0 16px;font-size:14px;line-height:1.65;color:#151618;">${safe}</p>`
  })
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:520px;">${paragraphs.join('')}</div>`
}

export async function sendNoticeEmail(email: NoticeEmail): Promise<{ sent: boolean; reason?: string }> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) return { sent: false, reason: 'no_api_key' }
  const from = process.env.RESEND_FROM || 'SpaceNode <onboarding@resend.dev>'
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method:  'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body:    JSON.stringify({
        from,
        to:      [email.to],
        subject: email.subject,
        text:    email.body,
        html:    noticeHtml(email.body),
      }),
    })
    if (!res.ok) {
      console.error('[asaas régua] Resend recusou o envio:', res.status)
      return { sent: false, reason: `resend_${res.status}` }
    }
    return { sent: true }
  } catch (err) {
    console.error('[asaas régua] falha no envio:', err instanceof Error ? err.message : err)
    return { sent: false, reason: 'exception' }
  }
}
