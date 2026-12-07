// Descadastro dos e-mails de novidades e ofertas, sem login (lib/email/unsubscribe.ts).
//
// Dois chamadores, o mesmo POST com u/t na URL:
//   • o botão da página /email/descadastrar → volta para a página com ?feito=1;
//   • o "cancelar inscrição" do provedor de e-mail (RFC 8058), que manda
//     List-Unsubscribe=One-Click no corpo → responde 200, sem redirecionar.
// Não há GET: abrir o link não descadastra (antivírus e pré-visualização
// abrem links sozinhos). O único efeito possível é sair da lista.

import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { saveEmailPreference } from '@/lib/email/preferences'
import { verifyUnsubscribeToken } from '@/lib/email/unsubscribe'

export async function POST(request: NextRequest) {
  const url = new URL(request.url)
  const userId = url.searchParams.get('u')
  const token = url.searchParams.get('t')

  let oneClick = false
  try {
    const body = await request.text()
    oneClick = body.length <= 256 && new URLSearchParams(body).get('List-Unsubscribe') === 'One-Click'
  } catch {
    oneClick = false
  }

  const page = new URL('/email/descadastrar', url.origin)
  if (userId) page.searchParams.set('u', userId)
  if (token) page.searchParams.set('t', token)

  if (!verifyUnsubscribeToken(userId, token)) {
    if (oneClick) return new NextResponse('Link inválido.', { status: 400 })
    page.searchParams.set('erro', '1')
    return NextResponse.redirect(page, 303)
  }

  const saved = await saveEmailPreference(createAdminClient(), userId!, { optIn: false, source: 'unsubscribe_link' })
  if (oneClick) {
    return saved
      ? new NextResponse('Descadastro feito.', { status: 200 })
      : new NextResponse('Tente novamente.', { status: 503 })
  }
  page.searchParams.set(saved ? 'feito' : 'erro', '1')
  return NextResponse.redirect(page, 303)
}
