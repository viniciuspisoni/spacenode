// Avisos da revisão da Equipe por email (Resend, HTTP direto, como o convite).
//
// Dois avisos, os dois curtos:
//   • 'requested' → para dono e admins: "Ana enviou uma imagem para revisão."
//   • 'decided'   → para quem fez a imagem: "Sua imagem foi aprovada." ou
//                   "Pediram um ajuste na sua imagem." com o comentário.
// Sem RESEND_API_KEY não envia nada e o fluxo segue (a tela Equipe mostra tudo).

type ReviewEmail =
  | { kind: 'requested'; to: string[]; authorName: string; workspaceName: string; note: string | null; url: string }
  | { kind: 'decided'; to: string[]; reviewerName: string; workspaceName: string; approved: boolean; note: string | null; url: string }

export async function sendReviewEmail(args: ReviewEmail): Promise<{ sent: boolean; reason?: string }> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) return { sent: false, reason: 'no_api_key' }
  const to = [...new Set(args.to.filter(Boolean))]
  if (!to.length) return { sent: false, reason: 'no_recipient' }

  const from = process.env.RESEND_FROM || 'SpaceNode <onboarding@resend.dev>'
  const ws = escapeHtml(args.workspaceName)
  const url = escapeHtml(args.url)

  const subject = args.kind === 'requested'
    ? `${args.authorName} enviou uma imagem para revisão`
    : args.approved ? 'Sua imagem foi aprovada' : 'Pediram um ajuste na sua imagem'
  const title = args.kind === 'requested'
    ? `${escapeHtml(args.authorName)} enviou uma imagem para revisão.`
    : args.approved ? 'Sua imagem foi aprovada.' : 'Pediram um ajuste na sua imagem.'
  const lead = args.kind === 'requested'
    ? `Ela está na fila de revisão da equipe <b style="color:#151618;">${ws}</b>.`
    : `${escapeHtml(args.reviewerName)} revisou a imagem na equipe <b style="color:#151618;">${ws}</b>.`
  const cta = args.kind === 'requested' ? 'Revisar agora' : 'Ver na Equipe'
  const note = args.note
    ? `<p style="margin:0 0 26px;padding:14px 16px;border-left:2px solid #4d6685;background:#f7f7f5;font-size:14px;line-height:1.6;color:#151618;white-space:pre-line;">${escapeHtml(args.note)}</p>`
    : ''

  const html = `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0;padding:0;background:#f7f7f5;">
    <tr>
      <td align="center" style="padding:32px 16px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
        <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="max-width:480px;width:100%;background:#ffffff;border:1px solid #e8e9e7;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="background:#000000;padding:22px 28px;">
              <img src="https://spacenode.app/brand/spacenode-logo-horizontal.png" width="176" height="32" alt="SpaceNode" style="display:block;border:0;max-width:100%;height:auto;">
            </td>
          </tr>
          <tr>
            <td style="padding:34px 28px 28px;">
              <p style="margin:0 0 10px;font-size:11px;letter-spacing:0.18em;text-transform:uppercase;color:#60646b;">Equipe</p>
              <h1 style="margin:0 0 12px;font-size:22px;font-weight:600;color:#151618;letter-spacing:-0.03em;line-height:1.2;">${title}</h1>
              <p style="margin:0 0 22px;font-size:14px;line-height:1.65;color:#60646b;">${lead}</p>
              ${note}
              <table role="presentation" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="border-radius:999px;background:#151618;">
                    <a href="${url}" style="display:inline-block;padding:12px 26px;font-size:14px;font-weight:500;color:#ffffff;text-decoration:none;border-radius:999px;">${cta}</a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px;border-top:1px solid #e8e9e7;background:#f7f7f5;">
              <span style="font-size:11px;color:#60646b;">SpaceNode · Visualize seus projetos.</span>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>`

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method:  'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body:    JSON.stringify({ from, to, subject, html }),
    })
    if (!res.ok) {
      console.error('[sendReviewEmail] Resend', res.status, await res.text().catch(() => ''))
      return { sent: false, reason: `resend_${res.status}` }
    }
    return { sent: true }
  } catch (e) {
    console.error('[sendReviewEmail]', e)
    return { sent: false, reason: 'exception' }
  }
}

function escapeHtml(s: string): string {
  const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  return s.replace(/[&<>"']/g, (c) => map[c])
}
