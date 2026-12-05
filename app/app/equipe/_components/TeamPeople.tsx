'use client'

// Pessoas da equipe numa lista com hairline: nome grande, papel, imagens e nodes
// do mês (com a cota, no Studio) e a última atividade. O gestor abre "Gerenciar"
// na linha para mudar papel, cota ou remover, e convida no fim da lista, onde
// também ficam os convites pendentes. Membro comum vê só a própria linha.

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { PersonView, TeamInvite } from '@/lib/equipe/types'
import styles from '../Equipe.module.css'
import { ROLE_LABEL, num, relTime, shortDate } from './format'

export default function TeamPeople({
  people, invites, seatLimit, isManager, quotasEnabled, canInvite, showFeedLink, showInvite = true,
}: {
  people: PersonView[]
  invites: TeamInvite[]
  seatLimit: number
  isManager: boolean
  quotasEnabled: boolean
  /** Convite liberado (Pro ou acima e com assento livre). */
  canInvite: boolean
  /** Linha leva ao mural filtrado pela pessoa. */
  showFeedLink: boolean
  /** Bloco de convite e convites pendentes (só para o gestor). */
  showInvite?: boolean
}) {
  const router = useRouter()
  const [managing, setManaging] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function post(url: string, body?: unknown): Promise<boolean> {
    setBusy(true); setError(null)
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      })
      if (!res.ok) {
        setError((await res.json().catch(() => ({}))).error ?? 'Ação não concluída.')
        return false
      }
      router.refresh()
      return true
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <ol className={styles.people}>
        {people.map((p, i) => {
          const manageable = isManager && p.role !== 'owner'
          const over = p.cap !== null && p.monthNodes >= p.cap
          return (
            <li key={p.userId} className={styles.person}>
              <div className={styles.personRow}>
                <span className={styles.personN}>{String(i + 1).padStart(2, '0')}</span>
                <div className={styles.personName}>
                  <strong>
                    {showFeedLink
                      ? <Link href={`/app/equipe?pessoa=${p.userId}#mural`} style={{ textDecoration: 'none' }}>{p.name}</Link>
                      : p.name}
                  </strong>
                  <small>
                    <span className={styles.role}>{ROLE_LABEL[p.role]}</span>
                    {p.isSelf ? ' · você' : ''}
                    {p.email && p.email !== p.name ? ` · ${p.email}` : ''}
                  </small>
                </div>
                <div className={styles.stat}>
                  <strong>{num(p.monthImages)}</strong>
                  <small>imagens no mês</small>
                </div>
                <div className={styles.stat}>
                  <strong style={over ? { color: 'var(--error)' } : undefined}>{num(p.monthNodes)}</strong>
                  <small>{p.cap !== null && p.role !== 'owner' ? `de ${num(p.cap)} nodes da cota` : 'nodes no mês'}</small>
                  {p.cap !== null && p.role !== 'owner' && (
                    <div className={styles.quotaTrack} role="meter" aria-label={`Cota de ${p.name}`} aria-valuemin={0} aria-valuemax={p.cap} aria-valuenow={Math.min(p.monthNodes, p.cap)}>
                      <div className={`${styles.quotaFill} ${over ? styles.quotaOver : ''}`} style={{ width: `${p.cap > 0 ? Math.min(100, Math.round((p.monthNodes / p.cap) * 100)) : 100}%` }} />
                    </div>
                  )}
                </div>
                <div className={`${styles.stat} ${styles.personLast}`}>
                  <strong style={{ fontSize: 15, fontWeight: 500 }}>{relTime(p.lastActivity)}</strong>
                  <small>última imagem</small>
                </div>
                <div className={styles.personActions}>
                  {manageable && (
                    <button type="button" className={styles.ghost} aria-expanded={managing === p.userId}
                      onClick={() => { setManaging(m => (m === p.userId ? null : p.userId)); setConfirmRemove(null); setError(null) }}>
                      {managing === p.userId ? 'Fechar' : 'Gerenciar'}
                    </button>
                  )}
                </div>
              </div>

              {manageable && managing === p.userId && (
                <div className={styles.manage}>
                  <label className={styles.field}>
                    Papel
                    <select className={styles.select} value={p.role} disabled={busy}
                      onChange={e => post(`/api/workspaces/members/${p.userId}`, { action: 'set_role', role: e.target.value })}>
                      <option value="member">Membro</option>
                      <option value="admin">Admin</option>
                    </select>
                    <span>Admin revisa, convida e vê o mural.</span>
                  </label>
                  {(quotasEnabled || p.cap !== null) && (
                    <QuotaField key={`${p.userId}:${p.cap ?? 'none'}`} person={p} editable={quotasEnabled} busy={busy}
                      onSave={cap => post(`/api/workspaces/members/${p.userId}`, { action: 'set_quota', cap })} />
                  )}
                  {confirmRemove === p.userId ? (
                    <div className={styles.qActions}>
                      <span style={{ fontSize: 13 }}>Remover {p.name}? A pessoa volta para a conta individual.</span>
                      <button type="button" className={`${styles.ghost} ${styles.danger}`} disabled={busy}
                        onClick={async () => { if (await post(`/api/workspaces/members/${p.userId}`, { action: 'remove' })) setManaging(null) }}>
                        Sim, remover
                      </button>
                      <button type="button" className={styles.ghost} onClick={() => setConfirmRemove(null)}>Não</button>
                    </div>
                  ) : (
                    <button type="button" className={`${styles.ghost} ${styles.danger}`} onClick={() => setConfirmRemove(p.userId)}>
                      Remover da equipe
                    </button>
                  )}
                  {!quotasEnabled && p.cap === null && (
                    <span className={styles.muted} style={{ fontSize: 12 }}>Cota mensal por pessoa: plano Studio.</span>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ol>
      {error && <p className={styles.error} role="alert">{error}</p>}

      {isManager && showInvite && (
        <InviteBlock invites={invites} seatLimit={seatLimit} seatsUsed={people.length + invites.length} canInvite={canInvite} />
      )}
    </>
  )
}

function QuotaField({ person, editable, busy, onSave }: {
  person: PersonView
  editable: boolean
  busy: boolean
  onSave: (cap: number | null) => void
}) {
  const [value, setValue] = useState(person.cap === null ? '' : String(person.cap))

  function commit() {
    const t = value.trim()
    const next = t === '' ? null : Number(t)
    if (next !== null && (!Number.isInteger(next) || next < 0)) { setValue(person.cap === null ? '' : String(person.cap)); return }
    if (next !== person.cap) onSave(next)
  }

  if (!editable) {
    return (
      <div className={styles.field}>
        Cota mensal
        <button type="button" className={styles.ghost} disabled={busy} onClick={() => onSave(null)}>
          Tirar a cota de {num(person.cap ?? 0)} nodes
        </button>
      </div>
    )
  }
  return (
    <label className={styles.field}>
      Cota de nodes por mês
      <input className={styles.input} type="number" min={0} step={10} inputMode="numeric" placeholder="Sem teto"
        value={value} disabled={busy}
        onChange={e => setValue(e.target.value)} onBlur={commit}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
    </label>
  )
}

function InviteBlock({ invites, seatLimit, seatsUsed, canInvite }: {
  invites: TeamInvite[]
  seatLimit: number
  seatsUsed: number
  canInvite: boolean
}) {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'member' | 'admin'>('member')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [link, setLink] = useState<{ url: string; emailed: boolean } | null>(null)
  const [copied, setCopied] = useState(false)
  const full = seatsUsed >= seatLimit

  async function invite(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null); setLink(null); setCopied(false)
    try {
      const res = await fetch('/api/workspaces/invites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), role }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setError(json.error ?? 'Não foi possível convidar.'); return }
      setLink({ url: json.url as string, emailed: Boolean(json.emailed) })
      setEmail('')
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  async function revoke(id: string) {
    setError(null)
    const res = await fetch(`/api/workspaces/invites/${id}/revoke`, { method: 'POST' })
    if (!res.ok) setError((await res.json().catch(() => ({}))).error ?? 'Não foi possível revogar.')
    else router.refresh()
  }

  async function copy() {
    if (!link) return
    try { await navigator.clipboard.writeText(link.url); setCopied(true); setTimeout(() => setCopied(false), 1800) } catch { /* sem permissão */ }
  }

  return (
    <div style={{ marginTop: 48 }}>
      <div className={styles.head} style={{ marginBottom: 0 }}>
        <p className={styles.eyebrow}>Convidar</p>
        <span className={styles.muted} style={{ fontSize: 13 }}>{num(Math.min(seatsUsed, seatLimit))} de {num(seatLimit)} assentos{seatsUsed > seatLimit ? ` · ${num(seatsUsed - seatLimit)} acima do plano` : ''}</span>
      </div>

      {!canInvite || full ? (
        <p className={styles.note} style={{ marginTop: 16 }}>
          {seatsUsed > seatLimit
            ? <>A equipe está acima dos {num(seatLimit)} assentos do plano. Quem já está continua; para convidar, libere assentos ou <Link href="/app/billing" className={styles.linkCta}>mude de plano</Link>.</>
            : <>Os {num(seatLimit)} assentos do plano estão ocupados. Remova alguém ou <Link href="/app/billing" className={styles.linkCta}>mude de plano</Link> para convidar mais gente.</>}
        </p>
      ) : (
        <form className={styles.invite} onSubmit={invite}>
          <label className={styles.field}>
            Email
            <input className={styles.input} type="email" required placeholder="email@escritorio.com.br" value={email} onChange={e => setEmail(e.target.value)} />
          </label>
          <label className={styles.field}>
            Papel
            <select className={styles.select} value={role} onChange={e => setRole(e.target.value as 'member' | 'admin')}>
              <option value="member">Membro</option>
              <option value="admin">Admin</option>
            </select>
          </label>
          <button type="submit" className={styles.cta} disabled={busy}>{busy ? 'Convidando…' : 'Convidar'}</button>
        </form>
      )}

      {link && (
        <div>
          <p className={styles.okMsg}>
            {link.emailed ? 'Convite enviado por email. O link também funciona, se preferir mandar por outro canal.' : 'Convite criado. Envie o link para a pessoa: só o email convidado consegue aceitar.'}
          </p>
          <div className={styles.linkBox}>
            <input className={styles.input} readOnly value={link.url} aria-label="Link do convite" />
            <button type="button" className={styles.ghost} onClick={copy}>{copied ? 'Copiado' : 'Copiar'}</button>
          </div>
        </div>
      )}
      {error && <p className={styles.error} role="alert">{error}</p>}

      {invites.length > 0 && (
        <ul className={styles.pending}>
          {invites.map(inv => (
            <li key={inv.id} className={styles.pendingRow}>
              <span>{inv.email} <small>· {inv.role === 'admin' ? 'admin' : 'membro'} · convite vale até {shortDate(inv.expiresAt)}</small></span>
              <button type="button" className={styles.ghost} onClick={() => revoke(inv.id)}>Revogar</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
