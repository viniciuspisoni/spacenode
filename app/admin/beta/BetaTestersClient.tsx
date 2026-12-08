'use client'

// Painel /admin/beta: ativar uma conta pelo e-mail e desativar/reativar quem já
// está no grupo. Depois de cada mudança, router.refresh() relê a página no servidor.

import { useState, useTransition, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import type { BetaTester } from '@/lib/beta-feedback/admin'

const card = 'rounded-xl border border-border bg-bg-elevated p-5'
const input = 'rounded-lg border border-border-strong bg-bg-elevated px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-text-secondary'
const button = 'rounded-lg border border-border-strong px-4 py-2 text-sm hover:bg-surface disabled:opacity-40'
const day = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'America/Sao_Paulo' }).format(new Date(iso))

async function call(method: 'POST' | 'PATCH', body: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  try {
    const res = await fetch('/api/admin/beta/testers', {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { ok: res.ok, data: await res.json().catch(() => ({})) }
  } catch {
    return { ok: false, data: { error: 'Sem conexão.' } }
  }
}

export default function BetaTestersClient({ testers }: { testers: BetaTester[] }) {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [note, setNote] = useState('')
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [, startTransition] = useTransition()

  const active = testers.filter(t => !t.revokedAt)
  const revoked = testers.filter(t => t.revokedAt)

  async function activate(e: FormEvent) {
    e.preventDefault()
    if (!email.trim() || busy) return
    setBusy('new')
    setMessage(null)
    const { ok, data } = await call('POST', { email, note })
    setBusy(null)
    if (!ok) { setMessage({ tone: 'error', text: String(data.error ?? 'Não foi possível ativar.') }); return }
    setMessage({ tone: 'ok', text: `${data.name || data.email} agora vê a ficha.` })
    setEmail('')
    setNote('')
    startTransition(() => router.refresh())
  }

  async function setActive(t: BetaTester, next: boolean) {
    if (busy) return
    setBusy(t.userId)
    setMessage(null)
    const { ok, data } = await call('PATCH', { userId: t.userId, active: next })
    setBusy(null)
    if (!ok) { setMessage({ tone: 'error', text: String(data.error ?? 'Não foi possível mudar.') }); return }
    setMessage({ tone: 'ok', text: `${t.name || t.email} ${next ? 'voltou ao grupo' : 'saiu do grupo'}.` })
    startTransition(() => router.refresh())
  }

  const row = (t: BetaTester) => (
    <tr key={t.userId} className="border-t border-border align-top">
      <td className="py-3 pr-4">
        <p className="font-medium">{t.name || '—'}</p>
        <p className="text-text-tertiary">{t.email}</p>
        {t.note && <p className="mt-1 text-text-secondary">{t.note}</p>}
      </td>
      <td className="py-3 pr-4 text-text-secondary">{t.plan ?? '—'}</td>
      <td className="whitespace-nowrap py-3 pr-4 text-text-secondary">{day(t.invitedAt)}</td>
      <td className="py-3 pr-4 tabular-nums">
        {t.responses}
        {t.lastResponseAt && <span className="block text-text-tertiary">última em {day(t.lastResponseAt)}</span>}
      </td>
      <td className="py-3 text-right">
        <button type="button" className={button} disabled={busy !== null} onClick={() => setActive(t, !!t.revokedAt)}>
          {busy === t.userId ? '…' : t.revokedAt ? 'Reativar' : 'Desativar'}
        </button>
      </td>
    </tr>
  )

  return (
    <section className="space-y-4" aria-labelledby="beta-pessoas">
      <div>
        <h2 id="beta-pessoas" className="text-xl font-medium tracking-tight">Pessoas</h2>
        <p className="mt-1 text-sm text-text-secondary">
          {active.length} {active.length === 1 ? 'ativa' : 'ativas'}. Quem está ativo vê “Ficha beta” na barra lateral e um convite no Dashboard até responder.
        </p>
      </div>

      <form onSubmit={activate} className={`${card} flex flex-wrap items-end gap-3`}>
        <label className="flex min-w-64 flex-1 flex-col gap-1.5 text-sm">
          <span className="text-text-secondary">E-mail da conta</span>
          <input className={input} type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="arquiteta@escritorio.com.br" autoComplete="off" />
        </label>
        <label className="flex min-w-64 flex-1 flex-col gap-1.5 text-sm">
          <span className="text-text-secondary">Nota (opcional, só você vê)</span>
          <input className={input} type="text" maxLength={200} value={note} onChange={e => setNote(e.target.value)} placeholder="Ex.: escritório de interiores, usa SketchUp" />
        </label>
        <button type="submit" className={button} disabled={busy !== null || !email.trim()}>{busy === 'new' ? 'Ativando…' : 'Ativar'}</button>
        {message && (
          <p role="status" className={`w-full text-sm ${message.tone === 'error' ? 'text-error' : 'text-text-secondary'}`}>{message.text}</p>
        )}
      </form>

      {testers.length > 0 && (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-left text-sm">
            <thead className="text-text-tertiary">
              <tr>
                <th className="pb-2 pr-4 font-normal">Pessoa</th>
                <th className="pb-2 pr-4 font-normal">Plano</th>
                <th className="pb-2 pr-4 font-normal">Ativada em</th>
                <th className="pb-2 pr-4 font-normal">Fichas</th>
                <th className="pb-2" />
              </tr>
            </thead>
            <tbody>{active.map(row)}</tbody>
            {revoked.length > 0 && (
              <tbody>
                <tr><td colSpan={5} className="pb-1 pt-5 text-xs uppercase tracking-[0.15em] text-text-tertiary">Desativadas</td></tr>
                {revoked.map(row)}
              </tbody>
            )}
          </table>
        </div>
      )}
    </section>
  )
}
