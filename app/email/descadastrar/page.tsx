// /email/descadastrar — o link do rodapé dos e-mails de novidades e ofertas.
// Abrir não descadastra: o botão envia o POST para /api/email/unsubscribe, que
// volta aqui com ?feito=1 (ou ?erro=1). Não precisa de login e não mostra o
// e-mail da conta. Ver lib/email/unsubscribe.ts.

import type { Metadata } from 'next'
import Link from 'next/link'
import { Brandmark } from '@/components/brand'
import { verifyUnsubscribeToken } from '@/lib/email/unsubscribe'
import { SUPPORT_EMAIL } from '@/lib/support'

export const metadata: Metadata = {
  title: 'Novidades por e-mail · SpaceNode',
  robots: { index: false, follow: false },
}

type Search = { u?: string; t?: string; feito?: string; erro?: string }

const text = { margin: 0, fontSize: 15, lineHeight: 1.6, color: 'var(--color-text-secondary)' } as const
const link = { color: 'var(--color-text-primary)', textDecoration: 'underline', textUnderlineOffset: 3 } as const

export default async function DescadastrarPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { u, t, feito, erro } = await searchParams
  const valid = verifyUnsubscribeToken(u, t)

  let title: string
  let body: React.ReactNode
  if (!valid) {
    title = 'Este link não funciona mais.'
    body = (
      <p style={text}>
        Para parar de receber novidades por e-mail, entre na sua conta e desmarque a opção em{' '}
        <Link href="/app/conta" style={link}>Conta</Link>. Se precisar de ajuda, escreva para{' '}
        <a href={`mailto:${SUPPORT_EMAIL}`} style={link}>{SUPPORT_EMAIL}</a>.
      </p>
    )
  } else if (feito) {
    title = 'Pronto. Você saiu da lista.'
    body = (
      <p style={text}>
        Você não vai mais receber novidades e ofertas da SpaceNode por e-mail. Avisos da sua conta, como
        pagamentos e segurança, continuam chegando. Mudou de ideia? Em <Link href="/app/conta" style={link}>Conta</Link>{' '}
        você volta a receber.
      </p>
    )
  } else {
    title = 'Parar de receber novidades por e-mail?'
    body = (
      <>
        <p style={text}>
          Você deixa de receber lançamentos, dicas e ofertas da SpaceNode por e-mail. Avisos da sua conta, como
          pagamentos e segurança, continuam chegando.
        </p>
        {erro && (
          <p role="alert" style={{ ...text, color: 'var(--color-error)' }}>
            Não foi possível concluir agora. Tente de novo em instantes.
          </p>
        )}
        <form method="POST" action={`/api/email/unsubscribe?u=${encodeURIComponent(u!)}&t=${encodeURIComponent(t!)}`}>
          <button type="submit" style={{
            minHeight: 48, padding: '12px 24px', border: 0, borderRadius: 999, cursor: 'pointer',
            background: 'var(--color-text-primary)', color: 'var(--color-bg)', fontSize: 15, fontWeight: 500,
          }}>
            Sair da lista
          </button>
        </form>
      </>
    )
  }

  // Quem chega pelo e-mail costuma não ter escolhido cookies ainda: o aviso
  // ocupa o pé da tela, e a página reserva a altura dele (--sn-consent-h,
  // components/analytics/ConsentBanner.tsx) para o botão não ficar coberto.
  return (
    <main style={{
      minHeight: '100dvh', background: 'var(--color-bg)', color: 'var(--color-text-primary)',
      display: 'grid', placeItems: 'center', boxSizing: 'border-box',
      padding: '32px 20px calc(32px + var(--sn-consent-h, 0px))',
    }}>
      <div style={{ width: '100%', maxWidth: 460, display: 'grid', gap: 24 }}>
        <Brandmark size={28} />
        <p style={{ margin: 0, fontSize: 12, letterSpacing: '0.18em', textTransform: 'uppercase', color: 'var(--color-text-tertiary)' }}>
          Novidades por e-mail
        </p>
        <h1 style={{ margin: 0, fontSize: 30, fontWeight: 600, letterSpacing: '-0.04em', lineHeight: 1.1 }}>{title}</h1>
        {body}
      </div>
    </main>
  )
}
