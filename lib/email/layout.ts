// Layout único dos emails da SpaceNode, na identidade do 3.0 (LP /3):
// fundo preto, Geist 600 com tracking negativo, eyebrow em caixa alta,
// segunda linha do título em cinza, CTA em pílula branca, hairline e rodapé
// enxuto. Referência: components/landing3/Lp3.module.css.
//
// Quem usa:
//   - lib/email/auth-templates.ts → gera os templates do Supabase Auth em
//     supabase/templates/*.html (o teste tests/email-templates.test.ts
//     regrava os arquivos com `npx vitest run tests/email-templates.test.ts -u`).
//   - lib/email/send-invite-email.ts → convite de equipe, enviado pelo Resend.
//
// Regras de email que este arquivo segue (e que valem para qualquer mudança):
//   - Tudo em tabela e estilo inline; o <style> do <head> só melhora (fonte
//     Geist e ajuste de celular) e o email continua certo sem ele (Gmail com
//     conta que não é do Google descarta o <style>).
//   - Cores em hex, sem rgba: o hairline do site (branco a 12%) vira #242424.
//   - Sem comentário condicional do Outlook: o Supabase monta os templates com
//     html/template do Go, que apaga comentários. O botão usa mso-padding-alt,
//     que funciona sem eles.
//   - Os campos de EmailContent entram como HTML. Texto que vem do usuário
//     (nome de equipe, email) passa por escapeHtml() antes.

import { SUPPORT_EMAIL } from '@/lib/support'

const SITE = 'https://spacenode.app'

const C = {
  bg:    '#000000',
  ink:   '#f5f5f3',
  body:  '#d4d4d0',
  mute:  '#7a7a76',
  link:  '#a8a8a4',
  line:  '#242424',
  frame: '#333331',
} as const

const FONT = "'Geist',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"

export interface EmailContent {
  /** Vai no <title>; os clientes de email mostram o assunto real, este é só para o documento. */
  subject:    string
  /** Texto de prévia ao lado do assunto na caixa de entrada. */
  preheader:  string
  eyebrow:    string
  title:      string
  /** Segunda linha do título, em cinza (como na LP). */
  titleMute?: string
  lead:       string
  action?:    { label: string; href: string }
  /** Código grande (reautenticação), no lugar do botão. */
  code?:      string
  /** Endereço mostrado embaixo do botão para copiar e colar. */
  fallbackUrl?: string
  /** Linha de segurança ("Se você não pediu..."). */
  note?:      string
}

export function renderEmail(c: EmailContent): string {
  const title = c.titleMute
    ? `${c.title}<br><span style="color:${C.mute};">${c.titleMute}</span>`
    : c.title

  const action = c.action ? button(c.action.label, c.action.href) : ''
  const code = c.code ? codeBox(c.code) : ''

  const fallback = c.fallbackUrl
    ? `<p style="margin:32px 0 0;font-size:13px;line-height:1.6;color:${C.mute};">O botão não abriu? Copie e cole este endereço no navegador:<br><a href="${c.fallbackUrl}" style="color:${C.link};text-decoration:underline;word-break:break-all;">${c.fallbackUrl}</a></p>`
    : ''

  const note = c.note
    ? `<p style="margin:${c.fallbackUrl ? '16px' : '32px'} 0 0;font-size:13px;line-height:1.6;color:${C.mute};">${c.note}</p>`
    : ''

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${c.subject}</title>
<style>
@font-face { font-family: 'Geist'; font-style: normal; font-weight: 100 900; font-display: swap; src: url('${SITE}/fonts/geist-latin.woff2') format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
:root { color-scheme: light dark; supported-color-schemes: light dark; }
body { margin: 0; padding: 0; background: ${C.bg}; }
@media (max-width: 600px) {
  .sn-pad { padding-left: 24px !important; padding-right: 24px !important; }
  .sn-title { font-size: 36px !important; }
}
</style>
</head>
<body style="margin:0;padding:0;background:${C.bg};" bgcolor="${C.bg}">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${C.bg};">${c.preheader}${'&#8199;&#65279;&#847; '.repeat(30)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.bg}" style="background:${C.bg};">
  <tr>
    <td align="center" style="padding:0 12px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;font-family:${FONT};">

        <tr>
          <td class="sn-pad" style="padding:40px 32px 0;">
            <a href="${SITE}" style="text-decoration:none;"><img src="${SITE}/brand/spacenode-logo-horizontal.png" width="132" height="24" alt="SpaceNode" style="display:block;width:132px;height:24px;border:0;color:${C.ink};font-family:${FONT};font-size:18px;font-weight:600;"></a>
          </td>
        </tr>

        <tr>
          <td class="sn-pad" style="padding:72px 32px 0;">
            <p style="margin:0 0 20px;font-size:12px;line-height:1.4;font-weight:500;letter-spacing:0.18em;text-transform:uppercase;color:${C.mute};">${c.eyebrow}</p>
            <h1 class="sn-title" style="margin:0;font-size:44px;line-height:1.02;font-weight:600;letter-spacing:-0.045em;color:${C.ink};">${title}</h1>
            <p style="margin:28px 0 0;font-size:16px;line-height:1.55;color:${C.body};">${c.lead}</p>
            ${action}${code}${fallback}${note}
          </td>
        </tr>

        <tr>
          <td class="sn-pad" style="padding:72px 32px 48px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td valign="top" style="padding-top:20px;border-top:1px solid ${C.line};font-size:12px;line-height:1.7;color:${C.mute};">
                  SpaceNode<br>
                  <a href="mailto:${SUPPORT_EMAIL}" style="color:${C.mute};text-decoration:none;">${SUPPORT_EMAIL}</a>
                </td>
                <td valign="top" align="right" style="padding-top:20px;border-top:1px solid ${C.line};font-size:12px;line-height:1.7;color:${C.mute};">
                  <a href="${SITE}/termos" style="color:${C.mute};text-decoration:none;">Termos</a> · <a href="${SITE}/privacidade" style="color:${C.mute};text-decoration:none;">Privacidade</a>
                </td>
              </tr>
            </table>
          </td>
        </tr>

      </table>
    </td>
  </tr>
</table>
</body>
</html>
`
}

// Pílula branca com texto preto (o .cta da LP). O padding mora no <a> para a
// área clicável ser o botão inteiro; o Outlook do Windows ignora padding em
// <a> e usa o mso-padding-alt do <td>.
function button(label: string, href: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:36px 0 0;">
              <tr>
                <td align="center" bgcolor="#ffffff" style="border-radius:999px;background:#ffffff;mso-padding-alt:16px 30px;">
                  <a href="${href}" style="display:inline-block;padding:16px 30px;border-radius:999px;background:#ffffff;color:#000000;font-family:${FONT};font-size:15px;line-height:1.2;font-weight:500;text-decoration:none;">${label}</a>
                </td>
              </tr>
            </table>`
}

// Número grande num quadro de hairline (os "números grandes" da LP). O
// letter-spacing também sobra depois do último dígito: a direita tem menos
// padding para o número ficar centrado no quadro.
function codeBox(code: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:36px 0 0;">
              <tr>
                <td style="padding:20px 23px 20px 28px;border:1px solid ${C.frame};border-radius:16px;font-family:${FONT};font-size:40px;line-height:1;font-weight:600;letter-spacing:0.12em;color:${C.ink};">${code}</td>
              </tr>
            </table>`
}

/** Destaque dentro do lead: branco e 600, como o texto que acende na LP. */
export function strong(html: string): string {
  return `<b style="color:${C.ink};font-weight:600;">${html}</b>`
}

/** Escapa texto do usuário (nome de equipe, email) antes de ir para o HTML. */
export function escapeHtml(s: string): string {
  const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  return s.replace(/[&<>"']/g, (ch) => map[ch])
}
