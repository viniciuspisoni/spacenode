import { NextResponse } from 'next/server'
import { staffOr404 } from '@/lib/marketing/api'
import { sendNoticeEmail } from '@/lib/asaas/notices'

export const dynamic = 'force-dynamic'

// Decisão do dono sobre um rascunho da régua de cobrança (/admin/cobranca):
//  • send: envia pelo Resend o texto revisado (assunto e corpo podem ter sido
//    editados na tela) e marca como enviado;
//  • mark_sent: o dono mandou por outro canal; só registra;
//  • discard: não manda nada.
// Só staff (404 para o resto). Nada aqui roda sozinho.

type Action = 'send' | 'mark_sent' | 'discard'

export async function POST(req: Request) {
  const gate = await staffOr404()
  if (!gate.ok) return gate.res
  if (req.headers.get('origin') !== new URL(req.url).origin) {
    return NextResponse.json({ error: 'Origem inválida.' }, { status: 403 })
  }

  let body: { id?: unknown; action?: unknown; subject?: unknown; body?: unknown }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Dados inválidos.' }, { status: 400 }) }
  const id = typeof body.id === 'string' ? body.id : null
  const action = body.action as Action
  if (!id || !['send', 'mark_sent', 'discard'].includes(action)) {
    return NextResponse.json({ error: 'Dados inválidos.' }, { status: 400 })
  }

  const { admin, user } = gate.ctx
  const { data: notice, error: readErr } = await admin
    .from('asaas_billing_notices')
    .select('id, status, recipient, subject, body')
    .eq('id', id)
    .maybeSingle()
  if (readErr) return NextResponse.json({ error: 'Falha ao ler o rascunho.' }, { status: 503 })
  if (!notice) return NextResponse.json({ error: 'Rascunho não encontrado.' }, { status: 404 })
  if (notice.status !== 'draft') return NextResponse.json({ error: 'Este rascunho já foi decidido.' }, { status: 409 })

  const now = new Date().toISOString()

  if (action !== 'send') {
    const { data: done, error } = await admin.from('asaas_billing_notices')
      .update({ status: action === 'discard' ? 'discarded' : 'sent', decided_at: now, decided_by: user.id })
      .eq('id', id)
      .eq('status', 'draft')
      .select('id')
    if (error) return NextResponse.json({ error: 'Falha ao salvar.' }, { status: 503 })
    if (!done?.length) return NextResponse.json({ error: 'Este rascunho já foi decidido.' }, { status: 409 })
    return NextResponse.json({ status: action === 'discard' ? 'discarded' : 'sent' })
  }

  const subject = typeof body.subject === 'string' && body.subject.trim() ? body.subject.trim().slice(0, 200) : notice.subject
  const text = typeof body.body === 'string' && body.body.trim() ? body.body.trim().slice(0, 5000) : notice.body
  if (!notice.recipient) {
    return NextResponse.json({ error: 'Sem e-mail do cliente. Envie por outro canal e marque como enviado.' }, { status: 400 })
  }

  // Trava contra o clique duplo: decided_at preenchido = envio em andamento.
  const { data: claimed, error: claimErr } = await admin.from('asaas_billing_notices')
    .update({ decided_at: now, decided_by: user.id })
    .eq('id', id)
    .eq('status', 'draft')
    .is('decided_at', null)
    .select('id')
  if (claimErr) return NextResponse.json({ error: 'Falha ao salvar.' }, { status: 503 })
  if (!claimed?.length) return NextResponse.json({ error: 'Envio já em andamento.' }, { status: 409 })

  const sent = await sendNoticeEmail({ to: notice.recipient, subject, body: text })
  if (!sent.sent) {
    await admin.from('asaas_billing_notices').update({ decided_at: null, decided_by: null }).eq('id', id).eq('status', 'draft')
    const why = sent.reason === 'no_api_key'
      ? 'O envio de e-mail não está configurado (RESEND_API_KEY). Envie por outro canal e marque como enviado.'
      : 'O e-mail não saiu. Tente de novo em instantes.'
    return NextResponse.json({ error: why }, { status: 502 })
  }

  const { error: doneErr } = await admin.from('asaas_billing_notices')
    .update({ status: 'sent', subject, body: text })
    .eq('id', id)
  if (doneErr) console.error('[admin cobranca] e-mail enviado, mas o registro falhou:', doneErr)
  return NextResponse.json({ status: 'sent' })
}
