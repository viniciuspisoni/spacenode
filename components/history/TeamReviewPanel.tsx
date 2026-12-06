'use client'

// Revisão da Equipe dentro de "Detalhes da geração" (Histórico, Dashboard e a
// própria tela Equipe abrem o mesmo painel). Só aparece em escritório com Equipe
// (Pro em diante) e com mais de uma pessoa; a rota responde { enabled:false }
// para o resto e o painel não desenha nada.
//
//   • quem fez a imagem: "Enviar para revisão" (com recado opcional) ou o estado
//     da rodada aberta, com "Cancelar envio";
//   • dono/admin: "Aprovar" / "Pedir ajuste" na rodada aberta, ou aprovar direto;
//   • as rodadas anteriores, com os comentários, ficam embaixo.

import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { REVIEW_NOTE_MAX, REVIEW_STATUS_LABEL, type ReviewStatus } from '@/lib/equipe/reviews'
import type { GenerationKind } from '@/lib/history/generation-detail'

interface ReviewRound {
  id: string
  status: ReviewStatus
  requestNote: string | null
  reviewNote: string | null
  reviewerName: string | null
  createdAt: string
  decidedAt: string | null
}

type State =
  | { enabled: false }
  | { enabled: true; isAuthor: boolean; isManager: boolean; reviews: ReviewRound[] }

const fmt = (iso: string | null) => iso
  ? new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).format(new Date(iso))
  : ''

export function TeamReviewPanel({ kind, id }: { kind: GenerationKind; id: string }) {
  const [state, setState] = useState<State | null>(null)
  const [mode, setMode] = useState<'request' | 'changes' | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    const res = await fetch(`/api/workspaces/reviews?kind=${kind}&id=${encodeURIComponent(id)}`)
    const json = await res.json().catch(() => null)
    setState(res.ok && json ? json : { enabled: false })
  }, [kind, id])

  useEffect(() => {
    let alive = true
    fetch(`/api/workspaces/reviews?kind=${kind}&id=${encodeURIComponent(id)}`)
      .then(r => (r.ok ? r.json() : { enabled: false }))
      .then(json => { if (alive) setState(json) })
      .catch(() => { if (alive) setState({ enabled: false }) })
    return () => { alive = false }
  }, [kind, id])

  if (!state || !state.enabled) return null
  const open = state.reviews.find(r => r.status === 'pending') ?? null
  const last = state.reviews[0] ?? null
  const history = state.reviews.filter(r => r !== open)

  async function call(url: string, body: Record<string, unknown>) {
    setBusy(true); setError(null)
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (!res.ok) { setError((await res.json().catch(() => ({}))).error ?? 'Não foi possível salvar.'); return }
      setMode(null); setNote('')
      await refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <section style={S.wrap} aria-label="Revisão da equipe">
      <div className="spn-field-label" style={{ marginBottom: 8 }}>Revisão da equipe</div>

      {open ? (
        <>
          <p style={S.line}><b>{REVIEW_STATUS_LABEL.pending}</b> · enviada {fmt(open.createdAt)}</p>
          {open.requestNote && <p style={S.quote}>{open.requestNote}</p>}
        </>
      ) : last && last.status !== 'cancelled' ? (
        <p style={S.line}><b>{REVIEW_STATUS_LABEL[last.status]}</b>{last.reviewerName ? ` por ${last.reviewerName}` : ''} · {fmt(last.decidedAt ?? last.createdAt)}</p>
      ) : (
        <p style={S.line}>{state.isAuthor ? 'Peça a opinião de quem revisa antes de mandar ao cliente.' : 'Sem revisão ainda.'}</p>
      )}

      {mode ? (
        <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
          <textarea
            className="spn-textarea" rows={3} maxLength={REVIEW_NOTE_MAX} value={note} autoFocus
            onChange={e => setNote(e.target.value)}
            placeholder={mode === 'changes' ? 'O que precisa mudar?' : 'Recado para quem revisa (opcional). Ex.: é a proposta B da sala.'}
          />
          <div style={S.row}>
            <button type="button" className="spn-cta" style={S.btn} disabled={busy || (mode === 'changes' && !note.trim())}
              onClick={() => mode === 'request'
                ? call('/api/workspaces/reviews', { kind, id, note })
                : open && call(`/api/workspaces/reviews/${open.id}`, { action: 'request_changes', note })}>
              {busy ? 'Enviando…' : mode === 'request' ? 'Enviar para revisão' : 'Pedir ajuste'}
            </button>
            <button type="button" className="spn-ghost" onClick={() => { setMode(null); setNote('') }}>Cancelar</button>
          </div>
        </div>
      ) : (
        <div style={{ ...S.row, marginTop: 8 }}>
          {state.isManager && open && (
            <>
              <button type="button" className="spn-cta" style={S.btn} disabled={busy}
                onClick={() => call(`/api/workspaces/reviews/${open.id}`, { action: 'approve' })}>Aprovar</button>
              <button type="button" className="spn-ghost" disabled={busy} onClick={() => setMode('changes')}>Pedir ajuste</button>
            </>
          )}
          {state.isManager && !open && last?.status !== 'approved' && (
            <button type="button" className="spn-ghost" disabled={busy}
              onClick={() => call('/api/workspaces/reviews', { kind, id, decision: 'approve' })}>Aprovar imagem</button>
          )}
          {state.isAuthor && !open && !state.isManager && (
            <button type="button" className="spn-ghost" disabled={busy} onClick={() => setMode('request')}>
              {last?.status === 'changes_requested' ? 'Enviar de novo para revisão' : 'Enviar para revisão'}
            </button>
          )}
          {state.isAuthor && open && (
            <button type="button" className="spn-ghost" disabled={busy}
              onClick={() => call(`/api/workspaces/reviews/${open.id}`, { action: 'cancel' })}>Cancelar envio</button>
          )}
        </div>
      )}
      {error && <div className="spn-error" style={{ marginTop: 8 }}>{error}</div>}

      {history.some(r => r.status !== 'cancelled') && (
        <ul style={S.history}>
          {history.filter(r => r.status !== 'cancelled').map(r => (
            <li key={r.id} style={S.historyItem}>
              <span>{REVIEW_STATUS_LABEL[r.status]}{r.reviewerName ? ` · ${r.reviewerName}` : ''} · {fmt(r.decidedAt ?? r.createdAt)}</span>
              {r.reviewNote && <span style={S.historyNote}>{r.reviewNote}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

const S: Record<string, CSSProperties> = {
  wrap: { margin: '14px 0 4px', padding: '14px 0', borderTop: '0.5px solid var(--glass-line)', borderBottom: '0.5px solid var(--glass-line)' },
  line: { margin: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--color-text-secondary)' },
  quote: { margin: '8px 0 0', padding: '2px 0 2px 12px', borderLeft: '2px solid var(--color-azul-destaques, #4d6685)', fontSize: 13, lineHeight: 1.5, color: 'var(--color-text-primary)', whiteSpace: 'pre-line' },
  row: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  btn: { width: 'auto', minHeight: 36, padding: '0 16px' },
  history: { listStyle: 'none', margin: '12px 0 0', padding: 0, display: 'grid', gap: 8 },
  historyItem: { display: 'grid', gap: 2, fontSize: 12, color: 'var(--color-text-tertiary)' },
  historyNote: { color: 'var(--color-text-secondary)', whiteSpace: 'pre-line' },
}
