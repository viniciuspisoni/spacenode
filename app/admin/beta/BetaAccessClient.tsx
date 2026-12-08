'use client'

// Painel /admin/beta: quem vê as fichas. Equipes (o escritório inteiro, pelo
// e-mail de qualquer membro) e pessoas sozinhas, cada uma com o ritmo do check-in
// do projeto (7 ou 14 dias). Depois de cada mudança, router.refresh() relê a
// página no servidor.

import { useState, useTransition, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import type { BetaTeamRow, BetaTester } from '@/lib/beta-feedback/admin'

const card = 'rounded-xl border border-border bg-bg-elevated p-5'
const input = 'rounded-lg border border-border-strong bg-bg-elevated px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-text-secondary'
const button = 'rounded-lg border border-border-strong px-4 py-2 text-sm hover:bg-surface disabled:opacity-40'
const day = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'America/Sao_Paulo' }).format(new Date(iso))

const CADENCE_OPTIONS = [
  { days: 7, label: 'Toda semana' },
  { days: 14, label: 'A cada 15 dias' },
]

type Message = { tone: 'ok' | 'error'; text: string } | null
type Path = '/api/admin/beta/testers' | '/api/admin/beta/teams'

async function call(path: Path, method: 'POST' | 'PATCH', body: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  try {
    const res = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { ok: res.ok, data: await res.json().catch(() => ({})) }
  } catch {
    return { ok: false, data: { error: 'Sem conexão.' } }
  }
}

function CadenceSelect({ value, onChange, disabled, label }: { value: number; onChange: (days: number) => void; disabled?: boolean; label: string }) {
  return (
    <select className={input} aria-label={label} value={value} disabled={disabled} onChange={e => onChange(Number(e.target.value))}>
      {CADENCE_OPTIONS.map(o => <option key={o.days} value={o.days}>{o.label}</option>)}
    </select>
  )
}

/** Formulário de ativação: e-mail, ritmo e nota. */
function ActivateForm({ kind, busy, onSubmit }: {
  kind: 'team' | 'person'
  busy: boolean
  onSubmit: (v: { email: string; cadenceDays: number; note: string }) => Promise<boolean>
}) {
  const [email, setEmail] = useState('')
  const [note, setNote] = useState('')
  const [cadenceDays, setCadenceDays] = useState(14)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!email.trim() || busy) return
    if (await onSubmit({ email, cadenceDays, note })) { setEmail(''); setNote('') }
  }

  return (
    <form onSubmit={submit} className={`${card} flex flex-wrap items-end gap-3`}>
      <label className="flex min-w-60 flex-1 flex-col gap-1.5 text-sm">
        <span className="text-text-secondary">{kind === 'team' ? 'E-mail de alguém da equipe' : 'E-mail da conta'}</span>
        <input className={input} type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="arquiteta@escritorio.com.br" autoComplete="off" />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="text-text-secondary">Check-in</span>
        <CadenceSelect value={cadenceDays} onChange={setCadenceDays} label="Ritmo do check-in" />
      </label>
      <label className="flex min-w-60 flex-1 flex-col gap-1.5 text-sm">
        <span className="text-text-secondary">Nota (opcional, só você vê)</span>
        <input className={input} type="text" maxLength={200} value={note} onChange={e => setNote(e.target.value)} placeholder={kind === 'team' ? 'Ex.: 4 arquitetos, interiores de alto padrão' : 'Ex.: escritório de interiores, usa SketchUp'} />
      </label>
      <button type="submit" className={button} disabled={busy || !email.trim()}>{busy ? 'Ativando…' : kind === 'team' ? 'Ativar equipe' : 'Ativar pessoa'}</button>
    </form>
  )
}

export default function BetaAccessClient({ testers, teams }: { testers: BetaTester[]; teams: BetaTeamRow[] }) {
  const router = useRouter()
  const [message, setMessage] = useState<Message>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [, startTransition] = useTransition()

  async function run(id: string, path: Path, method: 'POST' | 'PATCH', body: unknown, done: (data: Record<string, unknown>) => string) {
    if (busy) return false
    setBusy(id)
    setMessage(null)
    const { ok, data } = await call(path, method, body)
    setBusy(null)
    if (!ok) { setMessage({ tone: 'error', text: String(data.error ?? 'Não foi possível.') }); return false }
    setMessage({ tone: 'ok', text: done(data) })
    startTransition(() => router.refresh())
    return true
  }

  const activeTeams = teams.filter(t => !t.revokedAt)
  const activeTesters = testers.filter(t => !t.revokedAt)
  const byActive = <T extends { revokedAt: string | null }>(list: T[]) => [...list.filter(x => !x.revokedAt), ...list.filter(x => x.revokedAt)]

  return (
    <section className="space-y-8" aria-labelledby="beta-acesso">
      <div>
        <h2 id="beta-acesso" className="text-xl font-medium tracking-tight">Quem vê as fichas</h2>
        <p className="mt-1 max-w-3xl text-sm text-text-secondary">
          Quem está ativo vê “Fichas beta” na barra lateral e um convite por vez no Dashboard: a ficha geral até responder e o check-in do projeto quando vence o ritmo. Ativou a pessoa e a equipe dela? Vale o ritmo mais curto.
        </p>
        {message && (
          <p role="status" className={`mt-3 text-sm ${message.tone === 'error' ? 'text-error' : 'text-text-secondary'}`}>{message.text}</p>
        )}
      </div>

      <div className="space-y-3">
        <div>
          <h3 className="text-base font-medium">Equipes <span className="text-text-tertiary">· {activeTeams.length} {activeTeams.length === 1 ? 'ativa' : 'ativas'}</span></h3>
          <p className="mt-1 text-sm text-text-tertiary">O escritório inteiro: todo membro ativo vê as fichas, inclusive quem entrar depois.</p>
        </div>
        <ActivateForm
          kind="team"
          busy={busy === 'new-team'}
          onSubmit={v => run('new-team', '/api/admin/beta/teams', 'POST', v, d => `Equipe ${String(d.name ?? '')} ativada.`)}
        />
        {teams.length > 0 && (
          <div className={`${card} overflow-x-auto`}>
            <table className="w-full text-left text-sm">
              <thead className="text-text-tertiary">
                <tr>
                  <th className="pb-2 pr-4 font-normal">Equipe</th>
                  <th className="pb-2 pr-4 font-normal">Membros</th>
                  <th className="pb-2 pr-4 font-normal">Ativada em</th>
                  <th className="pb-2 pr-4 font-normal">Check-ins</th>
                  <th className="pb-2 pr-4 font-normal">Ritmo</th>
                  <th className="pb-2" />
                </tr>
              </thead>
              <tbody>
                {byActive(teams).map(t => (
                  <tr key={t.workspaceId} className={`border-t border-border align-top ${t.revokedAt ? 'opacity-55' : ''}`}>
                    <td className="py-3 pr-4">
                      <p className="font-medium">{t.name}{t.revokedAt && <span className="ml-2 text-xs font-normal text-text-tertiary">desativada</span>}</p>
                      <p className="text-text-tertiary">{t.ownerName || t.ownerEmail || '—'}{t.ownerName && t.ownerEmail ? ` · ${t.ownerEmail}` : ''}</p>
                      {t.note && <p className="mt-1 text-text-secondary">{t.note}</p>}
                    </td>
                    <td className="py-3 pr-4 tabular-nums">{t.members}</td>
                    <td className="whitespace-nowrap py-3 pr-4 text-text-secondary">{day(t.invitedAt)}</td>
                    <td className="py-3 pr-4 tabular-nums">
                      {t.checkins}
                      {t.checkins > 0 && <span className="block text-text-tertiary">{t.respondents} {t.respondents === 1 ? 'pessoa' : 'pessoas'}{t.lastCheckinAt ? ` · último em ${day(t.lastCheckinAt)}` : ''}</span>}
                    </td>
                    <td className="py-3 pr-4">
                      <CadenceSelect
                        value={t.cadenceDays}
                        disabled={busy !== null}
                        label={`Ritmo do check-in de ${t.name}`}
                        onChange={days => run(t.workspaceId, '/api/admin/beta/teams', 'PATCH', { workspaceId: t.workspaceId, cadenceDays: days }, () => `${t.name}: check-in ${days === 7 ? 'toda semana' : 'a cada 15 dias'}.`)}
                      />
                    </td>
                    <td className="py-3 text-right">
                      <button
                        type="button"
                        className={button}
                        disabled={busy !== null}
                        onClick={() => run(t.workspaceId, '/api/admin/beta/teams', 'PATCH', { workspaceId: t.workspaceId, active: !!t.revokedAt }, () => `${t.name} ${t.revokedAt ? 'voltou ao grupo' : 'saiu do grupo'}.`)}
                      >
                        {busy === t.workspaceId ? '…' : t.revokedAt ? 'Reativar' : 'Desativar'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="space-y-3">
        <div>
          <h3 className="text-base font-medium">Pessoas <span className="text-text-tertiary">· {activeTesters.length} {activeTesters.length === 1 ? 'ativa' : 'ativas'}</span></h3>
          <p className="mt-1 text-sm text-text-tertiary">Uma conta sozinha, sem a equipe dela.</p>
        </div>
        <ActivateForm
          kind="person"
          busy={busy === 'new-person'}
          onSubmit={v => run('new-person', '/api/admin/beta/testers', 'POST', v, d => `${String(d.name || d.email || '')} agora vê as fichas.`)}
        />
        {testers.length > 0 && (
          <div className={`${card} overflow-x-auto`}>
            <table className="w-full text-left text-sm">
              <thead className="text-text-tertiary">
                <tr>
                  <th className="pb-2 pr-4 font-normal">Pessoa</th>
                  <th className="pb-2 pr-4 font-normal">Plano</th>
                  <th className="pb-2 pr-4 font-normal">Ativada em</th>
                  <th className="pb-2 pr-4 font-normal">Fichas</th>
                  <th className="pb-2 pr-4 font-normal">Ritmo</th>
                  <th className="pb-2" />
                </tr>
              </thead>
              <tbody>
                {byActive(testers).map(t => (
                  <tr key={t.userId} className={`border-t border-border align-top ${t.revokedAt ? 'opacity-55' : ''}`}>
                    <td className="py-3 pr-4">
                      <p className="font-medium">{t.name || '—'}{t.revokedAt && <span className="ml-2 text-xs font-normal text-text-tertiary">desativada</span>}</p>
                      <p className="text-text-tertiary">{t.email}</p>
                      {t.note && <p className="mt-1 text-text-secondary">{t.note}</p>}
                    </td>
                    <td className="py-3 pr-4 text-text-secondary">{t.plan ?? '—'}</td>
                    <td className="whitespace-nowrap py-3 pr-4 text-text-secondary">{day(t.invitedAt)}</td>
                    <td className="py-3 pr-4 tabular-nums">
                      {t.geral} geral · {t.checkins} check-in{t.checkins === 1 ? '' : 's'}
                      {t.lastResponseAt && <span className="block text-text-tertiary">última em {day(t.lastResponseAt)}</span>}
                    </td>
                    <td className="py-3 pr-4">
                      <CadenceSelect
                        value={t.cadenceDays}
                        disabled={busy !== null}
                        label={`Ritmo do check-in de ${t.name || t.email}`}
                        onChange={days => run(t.userId, '/api/admin/beta/testers', 'PATCH', { userId: t.userId, cadenceDays: days }, () => `${t.name || t.email}: check-in ${days === 7 ? 'toda semana' : 'a cada 15 dias'}.`)}
                      />
                    </td>
                    <td className="py-3 text-right">
                      <button
                        type="button"
                        className={button}
                        disabled={busy !== null}
                        onClick={() => run(t.userId, '/api/admin/beta/testers', 'PATCH', { userId: t.userId, active: !!t.revokedAt }, () => `${t.name || t.email} ${t.revokedAt ? 'voltou ao grupo' : 'saiu do grupo'}.`)}
                      >
                        {busy === t.userId ? '…' : t.revokedAt ? 'Reativar' : 'Desativar'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  )
}
