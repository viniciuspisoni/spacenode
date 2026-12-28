// Templates do Supabase Auth, montados com o layout único (lib/email/layout.ts).
//
// Fonte da verdade: este arquivo. Os HTML em supabase/templates/ são gerados
// a partir dele pelo teste tests/email-templates.test.ts; depois de mudar algo
// aqui, rode:
//
//   npx vitest run tests/email-templates.test.ts -u
//
// e cole cada arquivo (e o assunto) em Supabase Dashboard → Authentication →
// Email Templates. O painel não lê o repositório: arquivo mudado aqui só chega
// ao usuário depois de colado lá.
//
// As {{ .Variáveis }} são do Go template do Supabase e entram como texto puro.

import { renderEmail, strong, type EmailContent } from './layout'

export interface AuthTemplate {
  /** Nome do arquivo em supabase/templates/. */
  file:      string
  /** Nome do template no painel do Supabase. */
  dashboard: string
  /** Variáveis do Supabase usadas (sem chaves, para o comentário). */
  vars:      string
  content:   EmailContent
  /** Aviso extra no comentário do arquivo. */
  notice?:   string
}

const CONFIRM_URL = '{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=email'
const ACTION_URL = '{{ .ConfirmationURL }}'

export const AUTH_TEMPLATES: AuthTemplate[] = [
  {
    file: 'confirm-signup.html',
    dashboard: 'Confirm signup',
    vars: '.SiteURL e .TokenHash',
    notice:
      'O link aponta para /auth/confirm (verificação por token_hash), que funciona\n' +
      '  em qualquer navegador: o link padrão do Supabase só fechava a sessão no\n' +
      '  mesmo navegador do cadastro. O Site URL do projeto precisa ser\n' +
      '  https://spacenode.app.',
    content: {
      subject: 'Confirme seu email na SpaceNode',
      preheader: 'Um clique e a sua conta está ativa.',
      eyebrow: 'Cadastro',
      title: 'Boas-vindas à SpaceNode.',
      titleMute: 'Falta confirmar seu email.',
      lead: 'Confirme o endereço para ativar a conta e começar a criar.',
      action: { label: 'Confirmar email', href: CONFIRM_URL },
      fallbackUrl: CONFIRM_URL,
      note: 'Se você não criou esta conta, ignore este email.',
    },
  },
  {
    file: 'magic-link.html',
    dashboard: 'Magic Link',
    vars: '.ConfirmationURL',
    content: {
      subject: 'Seu link de acesso à SpaceNode',
      preheader: 'Entre sem senha. O link vale uma vez só.',
      eyebrow: 'Acesso',
      title: 'Seu link de acesso.',
      titleMute: 'Entre sem senha.',
      lead: 'Use o botão para entrar na SpaceNode. O link vale por tempo limitado e só funciona uma vez.',
      action: { label: 'Entrar na SpaceNode', href: ACTION_URL },
      fallbackUrl: ACTION_URL,
      note: 'Se você não pediu este acesso, ignore este email.',
    },
  },
  {
    file: 'reset-password.html',
    dashboard: 'Reset Password',
    vars: '.ConfirmationURL',
    content: {
      subject: 'Redefina sua senha da SpaceNode',
      preheader: 'Escolha uma senha nova para a sua conta.',
      eyebrow: 'Segurança',
      title: 'Redefina sua senha.',
      titleMute: 'Leva menos de um minuto.',
      lead: 'Recebemos um pedido para trocar a senha da sua conta na SpaceNode. Use o botão para criar uma nova.',
      action: { label: 'Redefinir senha', href: ACTION_URL },
      fallbackUrl: ACTION_URL,
      note: 'Se você não pediu isso, ignore este email. Sua senha continua a mesma.',
    },
  },
  {
    file: 'change-email.html',
    dashboard: 'Change Email Address',
    vars: '.ConfirmationURL e .NewEmail',
    content: {
      subject: 'Confirme seu novo email na SpaceNode',
      preheader: 'A troca só vale depois da confirmação.',
      eyebrow: 'Conta',
      title: 'Confirme o novo email.',
      titleMute: 'Falta um clique.',
      lead: `A sua conta na SpaceNode vai passar a usar ${strong('{{ .NewEmail }}')}.`,
      action: { label: 'Confirmar novo email', href: ACTION_URL },
      fallbackUrl: ACTION_URL,
      note: 'Se você não pediu esta troca, ignore este email. A conta segue com o email atual.',
    },
  },
  {
    file: 'invite-user.html',
    dashboard: 'Invite user',
    vars: '.ConfirmationURL',
    content: {
      subject: 'Seu convite para a SpaceNode',
      preheader: 'Crie sua conta e comece a renderizar seus projetos.',
      eyebrow: 'Convite',
      title: 'Seu convite chegou.',
      titleMute: 'Do print ao render.',
      lead: 'Crie sua conta na SpaceNode, a plataforma de visualização para arquitetura e interiores.',
      action: { label: 'Aceitar convite', href: ACTION_URL },
      fallbackUrl: ACTION_URL,
      note: 'Se você não esperava este convite, ignore este email.',
    },
  },
  {
    file: 'reauthentication.html',
    dashboard: 'Reauthentication',
    vars: '.Token (código, não é link)',
    content: {
      subject: 'Seu código de verificação da SpaceNode',
      preheader: 'Use o código para confirmar que é você.',
      eyebrow: 'Segurança',
      title: 'Confirme que é você.',
      titleMute: 'Use o código abaixo.',
      lead: 'Digite este código na SpaceNode para confirmar a ação na sua conta.',
      code: '{{ .Token }}',
      note: 'O código expira em alguns minutos. Se você não pediu isso, ignore este email.',
    },
  },
]

/** HTML completo do arquivo em supabase/templates/, com o comentário de instruções. */
export function buildAuthTemplate(t: AuthTemplate): string {
  const html = renderEmail(t.content)
  const notice = t.notice ? `\n\n  ${t.notice}` : ''
  const comment = `<!--
  GERADO por lib/email/auth-templates.ts — não edite à mão.
  Regerar: npx vitest run tests/email-templates.test.ts -u

  Supabase Dashboard → Authentication → Email Templates → "${t.dashboard}".
  Assunto: ${t.content.subject}
  Variáveis: ${t.vars}${notice}
-->
`
  // O comentário entra depois do DOCTYPE: antes dele, navegadores caem em quirks mode.
  return html.replace('<!DOCTYPE html>\n', `<!DOCTYPE html>\n${comment}`)
}
