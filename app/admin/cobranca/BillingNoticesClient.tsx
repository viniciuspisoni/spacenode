'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

export interface NoticeRow {
  id:              string
  user_id:         string
  subscription_id: string
  payment_id:      string
  step:            'payment_failed' | 'reminder' | 'ended'
  recipient:       string | null
  subject:         string
  body:            string
  status:          'draft' | 'sent' | 'discarded'
  created_at:      string
  decided_at:      string | null
}

const STEP_LABEL: Record<NoticeRow['step'], string> = {
  payment_failed: 'Cobrança recusada',
  reminder:       'Lembrete (2 dias antes do prazo)',
  ended:          'Assinatura encerrada',
}

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : ''

const box: React.CSSProperties = {
  border: '1px solid rgba(127,127,127,0.25)', borderRadius: 12, padding: 16, display: 'grid', gap: 10,
}
const btn: React.CSSProperties = {
  padding: '8px 14px', borderRadius: 8, border: '1px solid rgba(127,127,127,0.4)',
  background: 'transparent', color: 'inherit', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13,
}

function Draft({ n }: { n: NoticeRow }) {
  const router = useRouter()
  const [subject, setSubject] = useState(n.subject)
  const [body, setBody] = useState(n.body)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const decide = async (action: 'send' | 'mark_sent' | 'discard') => {
    if (action === 'send' && !window.confirm(`Enviar este e-mail para ${n.recipient}?`)) return
    setBusy(action); setError(null)
    const res = await fetch('/api/admin/billing-notices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: n.id, action, subject, body }),
    })
    const r = await res.json().catch(() => ({})) as { error?: string }
    setBusy(null)
    if (!res.ok) { setError(r.error ?? 'Falhou.'); return }
    router.refresh()
  }

  return (
    <div style={box}>
      <div style={{ fontSize: 12, opacity: 0.7 }}>
        {STEP_LABEL[n.step]} · {when(n.created_at)} · assinatura {n.subscription_id} · cobrança {n.payment_id}
      </div>
      <div style={{ fontSize: 13 }}>Para: <strong>{n.recipient ?? 'sem e-mail (enviar por outro canal)'}</strong></div>
      <input value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Assunto"
        style={{ ...btn, cursor: 'text', fontSize: 14, fontWeight: 600 }} />
      <textarea value={body} onChange={(e) => setBody(e.target.value)} aria-label="Mensagem" rows={12}
        style={{ ...btn, cursor: 'text', fontSize: 13, lineHeight: 1.6, resize: 'vertical' }} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button style={{ ...btn, fontWeight: 600 }} disabled={busy !== null || !n.recipient} onClick={() => decide('send')}>
          {busy === 'send' ? 'Enviando…' : 'Enviar e-mail'}
        </button>
        <button style={btn} disabled={busy !== null} onClick={() => decide('mark_sent')}>Já enviei por outro canal</button>
        <button style={btn} disabled={busy !== null} onClick={() => decide('discard')}>Descartar</button>
      </div>
      {error && <div style={{ color: 'var(--color-error, #d33)', fontSize: 13 }}>{error}</div>}
    </div>
  )
}

export default function BillingNoticesClient({ drafts, decided, unavailable }: {
  drafts: NoticeRow[]; decided: NoticeRow[]; unavailable: string | null
}) {
  return (
    <div style={{ maxWidth: 820, margin: '0 auto', padding: '48px 24px 96px', display: 'grid', gap: 24, fontFamily: "'Geist', system-ui, sans-serif" }}>
      <div>
        <h1 style={{ fontSize: 22, fontWeight: 600, margin: 0 }}>Cobrança · rascunhos da régua</h1>
        <p style={{ fontSize: 13, opacity: 0.7, lineHeight: 1.6, margin: '8px 0 0' }}>
          Mensal do Asaas. Nenhuma mensagem sai sozinha: revise, edite se quiser e decida.
          O aviso dentro do app aparece sem depender destes e-mails.
        </p>
      </div>
      {unavailable && <div style={{ ...box, fontSize: 13 }}>{unavailable}</div>}
      {!unavailable && drafts.length === 0 && <div style={{ ...box, fontSize: 13, opacity: 0.7 }}>Nenhum rascunho esperando.</div>}
      {drafts.map((n) => <Draft key={n.id} n={n} />)}
      {decided.length > 0 && (
        <div style={{ display: 'grid', gap: 8 }}>
          <h2 style={{ fontSize: 15, fontWeight: 600, margin: '16px 0 0' }}>Decididos</h2>
          {decided.map((n) => (
            <div key={n.id} style={{ fontSize: 12.5, opacity: 0.8 }}>
              {when(n.decided_at)} · {n.status === 'sent' ? 'enviado' : 'descartado'} · {STEP_LABEL[n.step]} · {n.recipient ?? 'sem e-mail'} · {n.subject}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
