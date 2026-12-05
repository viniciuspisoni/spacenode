'use client'

// Estilos da equipe para o Renderizar 3.0: luz, luminárias, motor e o texto de
// cena que dão a cara do escritório. O gestor cria, edita, apaga e escolhe o
// padrão (que já vem aplicado quando alguém abre o Renderizar 3.0). Todo o time
// vê a lista e abre o Renderizar 3.0 com um estilo aplicado.

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { FIXTURE_LIGHT_LABELS, type FixtureLights } from '@/lib/ai/fixture-lights'
import type { Render3EngineId } from '@/lib/render3/config'
import type { Render3Light } from '@/lib/render3/prompt'
import {
  MAX_TEAM_STYLES, TEAM_STYLE_LIGHTS, TEAM_STYLE_LIGHT_LABELS, TEAM_STYLE_NAME_MAX, TEAM_STYLE_SCENE_MAX,
  styleSummary, type TeamStyle,
} from '@/lib/equipe/styles'
import styles from '../Equipe.module.css'

export interface EngineOption { id: Render3EngineId; name: string; nodes: number }

type Draft = {
  name: string
  light: Render3Light
  fixtures: FixtureLights
  engine: Render3EngineId | null
  sceneText: string
  isDefault: boolean
}

const EMPTY: Draft = { name: '', light: 'original', fixtures: 'preserve', engine: null, sceneText: '', isDefault: false }
const FIXTURES = Object.keys(FIXTURE_LIGHT_LABELS) as FixtureLights[]

export default function TeamStyles({ styles: list, isManager, engines, render3Href }: {
  styles: TeamStyle[]
  isManager: boolean
  engines: EngineOption[]
  /** Link do Renderizar 3.0 (null quando a pessoa ainda não tem acesso). */
  render3Href: string | null
}) {
  const router = useRouter()
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)

  function startNew() { setDraft(EMPTY); setEditing('new'); setError(null) }
  function startEdit(s: TeamStyle) {
    setDraft({ name: s.name, light: s.light, fixtures: s.fixtures, engine: s.engine, sceneText: s.sceneText, isDefault: s.isDefault })
    setEditing(s.id); setError(null)
  }

  async function send(url: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown): Promise<boolean> {
    setBusy(true); setError(null)
    try {
      const res = await fetch(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      })
      if (!res.ok) { setError((await res.json().catch(() => ({}))).error ?? 'Não foi possível salvar.'); return false }
      router.refresh()
      return true
    } finally {
      setBusy(false)
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    const ok = editing === 'new'
      ? await send('/api/workspaces/styles', 'POST', draft)
      : await send(`/api/workspaces/styles/${editing}`, 'PATCH', { ...draft, isDefault: undefined })
    // Na edição, "padrão" vai à parte (é a única troca que mexe em outro estilo).
    if (ok && editing !== 'new' && editing) {
      const was = list.find(s => s.id === editing)?.isDefault ?? false
      if (draft.isDefault !== was) await send(`/api/workspaces/styles/${editing}`, 'PATCH', { isDefault: draft.isDefault })
    }
    if (ok) setEditing(null)
  }

  const form = (
    <form className={styles.form} onSubmit={save}>
      <label className={styles.formRow}>
        <span>Nome</span>
        <input className={styles.input} required maxLength={TEAM_STYLE_NAME_MAX} placeholder="Ex.: Residencial claro, fim de tarde"
          value={draft.name} onChange={e => setDraft(d => ({ ...d, name: e.target.value }))} autoFocus />
      </label>
      <div className={styles.formRow} role="group" aria-label="Luz">
        <span>Luz</span>
        <div className={styles.filterRow}>
          {TEAM_STYLE_LIGHTS.map(l => (
            <button key={l} type="button" className={styles.chip} aria-pressed={draft.light === l}
              onClick={() => setDraft(d => ({ ...d, light: l, fixtures: l === 'noite' && d.fixtures === 'preserve' ? 'on' : d.fixtures }))}>
              {TEAM_STYLE_LIGHT_LABELS[l]}
            </button>
          ))}
        </div>
      </div>
      <div className={styles.formRow} role="group" aria-label="Luminárias">
        <span>Luminárias</span>
        <div className={styles.filterRow}>
          {FIXTURES.map(f => (
            <button key={f} type="button" className={styles.chip} aria-pressed={draft.fixtures === f}
              onClick={() => setDraft(d => ({ ...d, fixtures: f }))}>
              {FIXTURE_LIGHT_LABELS[f]}
            </button>
          ))}
        </div>
      </div>
      <div className={styles.formRow} role="group" aria-label="Motor">
        <span>Motor</span>
        <div className={styles.filterRow}>
          <button type="button" className={styles.chip} aria-pressed={draft.engine === null} onClick={() => setDraft(d => ({ ...d, engine: null }))}>
            Padrão do app
          </button>
          {engines.map(x => (
            <button key={x.id} type="button" className={styles.chip} aria-pressed={draft.engine === x.id} onClick={() => setDraft(d => ({ ...d, engine: x.id }))}>
              {x.name} · {x.nodes} nodes
            </button>
          ))}
        </div>
      </div>
      <label className={styles.formRow}>
        <span>Acrescentar à cena</span>
        <textarea className={styles.textarea} maxLength={TEAM_STYLE_SCENE_MAX}
          placeholder="O que o escritório sempre quer na imagem. Ex.: vegetação tropical na varanda, decoração minimalista em tons de areia."
          value={draft.sceneText} onChange={e => setDraft(d => ({ ...d, sceneText: e.target.value }))} />
      </label>
      <div className={styles.formFoot}>
        <label className={styles.check}>
          <input type="checkbox" checked={draft.isDefault} onChange={e => setDraft(d => ({ ...d, isDefault: e.target.checked }))} />
          Padrão do escritório: já vem aplicado no Renderizar 3.0
        </label>
        <div className={styles.qActions}>
          <button type="submit" className={styles.ctaSmall} disabled={busy || !draft.name.trim()}>{busy ? 'Salvando…' : 'Salvar estilo'}</button>
          <button type="button" className={styles.ghost} onClick={() => setEditing(null)}>Cancelar</button>
        </div>
      </div>
      {error && <p className={styles.error} role="alert">{error}</p>}
    </form>
  )

  return (
    <>
      {list.length === 0 && editing !== 'new' && (
        <div className={styles.empty}>
          <p>{isManager ? 'Nenhum estilo ainda.' : 'O escritório ainda não salvou estilos.'}</p>
          <p>{isManager
            ? 'Salve a luz, as luminárias, o motor e o texto de cena que o escritório usa. Todo mundo aplica com um clique no Renderizar 3.0.'
            : 'Quando o dono ou um admin salvar, eles aparecem aqui e no Renderizar 3.0.'}</p>
        </div>
      )}

      {list.length > 0 && (
        <ol className={styles.styles}>
          {list.map((s, i) => (
            <li key={s.id}>
              {editing === s.id ? form : (
                <div className={styles.style}>
                  <span className={styles.personN}>{String(i + 1).padStart(2, '0')}</span>
                  <div style={{ minWidth: 0 }}>
                    <div className={styles.styleName}>
                      <strong>{s.name}</strong>
                      {s.isDefault && <em>Padrão</em>}
                    </div>
                    <p className={styles.styleSum}>{styleSummary(s)}</p>
                    {s.sceneText && <p className={styles.styleScene}>“{s.sceneText}”</p>}
                  </div>
                  <div className={styles.styleActions}>
                    {render3Href && (
                      <Link className={styles.ghost} href={`${render3Href}?estilo=${s.id}`}>Usar no Renderizar 3.0</Link>
                    )}
                    {isManager && (
                      <>
                        {!s.isDefault && (
                          <button type="button" className={styles.ghost} disabled={busy}
                            onClick={() => send(`/api/workspaces/styles/${s.id}`, 'PATCH', { isDefault: true })}>Tornar padrão</button>
                        )}
                        <button type="button" className={styles.ghost} disabled={busy} onClick={() => startEdit(s)}>Editar</button>
                        {confirmDelete === s.id ? (
                          <button type="button" className={`${styles.ghost} ${styles.danger}`} disabled={busy}
                            onClick={async () => { if (await send(`/api/workspaces/styles/${s.id}`, 'DELETE')) setConfirmDelete(null) }}>
                            Apagar mesmo
                          </button>
                        ) : (
                          <button type="button" className={`${styles.ghost} ${styles.danger}`} disabled={busy}
                            onClick={() => setConfirmDelete(s.id)}>Apagar</button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}

      {editing === 'new' && form}
      {error && editing === null && <p className={styles.error} role="alert">{error}</p>}

      {isManager && editing === null && list.length < MAX_TEAM_STYLES && (
        <p style={{ marginTop: 28 }}>
          <button type="button" className={styles.ctaSmall} onClick={startNew}>Novo estilo</button>
        </p>
      )}
    </>
  )
}
