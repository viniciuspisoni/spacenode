'use client'

// Uma ficha beta (/app/feedback/<ficha>) na identidade do 3.0: seções em ficha
// (número e título presos à esquerda, perguntas com hairline à direita), escolhas
// em pílula, escala em números e a pílula de enviar presa no rodapé. Serve as
// duas fichas (lib/beta-feedback/forms): a geral e o check-in do projeto, que tem
// seções que só aparecem conforme a resposta (a entrega, a equipe) e a pergunta
// do projeto ligada às pastas do Histórico. As respostas ficam guardadas neste
// navegador enquanto a pessoa preenche, e só saem dele quando ela envia.

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  OTHER, OTHER_MAX, PROJECT_NAME_MAX, otherKey, questionIn, questionsOf, sectionVisible, visibleQuestions,
  type FeedbackFormDef, type FormId, type GridQuestion, type MultiQuestion, type ProjectAnswer, type ProjectQuestion,
  type Question, type ScaleQuestion, type SingleQuestion, type TextQuestion,
} from '@/lib/beta-feedback/form'
import { FORMS } from '@/lib/beta-feedback/forms'
import type { ProjectFolder } from '@/lib/beta-feedback/folders'
import { isAnswered, missingRequired, parseFeedback } from '@/lib/beta-feedback/parse'
import styles from '../Feedback.module.css'

type Draft = Record<string, unknown>

export interface FeedbackFormProps {
  formId: FormId
  userId: string
  /** Avisos sob a abertura (prévia da equipe, último envio, ritmo do check-in). */
  notes?: string[]
  /** Pastas do Histórico da pessoa (só o check-in do projeto). */
  folders?: ProjectFolder[]
  /** Período do check-in em dias, para a contagem de imagens de cada pasta. */
  periodDays?: number
}

const longDate = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', timeZone: 'America/Sao_Paulo' }).format(new Date(iso))

const storageKey = (form: FeedbackFormDef, userId: string) => `sn-beta-${form.id}:v${form.version}:${userId}`

function readDraft(key: string): Draft | null {
  try {
    const raw = localStorage.getItem(key)
    const value = raw ? JSON.parse(raw) : null
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

function writeDraft(key: string, draft: Draft | null) {
  try {
    if (draft) localStorage.setItem(key, JSON.stringify(draft))
    else localStorage.removeItem(key)
  } catch { /* navegador sem armazenamento: a ficha só não sobrevive ao recarregar */ }
}

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

export default function FeedbackForm({ formId, userId, notes = [], folders = [], periodDays = 14 }: FeedbackFormProps) {
  const form = FORMS[formId]
  const key = storageKey(form, userId)
  const [answers, setAnswers] = useState<Draft>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [sending, setSending] = useState(false)
  const [formError, setFormError] = useState('')
  const [sentAt, setSentAt] = useState<string | null>(null)
  const topRef = useRef<HTMLDivElement>(null)

  // Rascunho deste navegador: lido depois da montagem (o servidor não tem como saber).
  // Pasta que sumiu do Histórico desde o rascunho volta a ficar em branco.
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const saved = readDraft(key)
      if (!saved) return
      for (const q of questionsOf(form)) {
        const p = saved[q.id] as ProjectAnswer | undefined
        if (q.kind === 'project' && p?.folderId && !folders.some(f => f.id === p.folderId)) delete saved[q.id]
      }
      setAnswers(saved)
    })
    return () => cancelAnimationFrame(raf)
  }, [key, form, folders])

  const update = (next: Draft, touched: string) => {
    setAnswers(next)
    writeDraft(key, next)
    if (errors[touched]) {
      setErrors(prev => {
        const next = { ...prev }
        delete next[touched]
        return next
      })
    }
    setFormError('')
  }

  const set = (id: string, value: unknown) => update({ ...answers, [id]: value }, id)

  const toggle = (q: MultiQuestion, optionId: string) => {
    const current = asList(answers[q.id])
    let next: string[]
    if (current.includes(optionId)) next = current.filter(id => id !== optionId)
    else if (optionId === q.exclusive) next = [optionId]
    else next = [...current.filter(id => id !== q.exclusive), optionId]
    if (q.max && next.length > q.max) return
    const draft: Draft = { ...answers, [q.id]: next }
    // Ferramenta desmarcada leva junto as notas dela.
    for (const grid of questionsOf(form)) {
      if (grid.kind === 'grid' && grid.from === q.id && draft[grid.id] && typeof draft[grid.id] === 'object') {
        draft[grid.id] = Object.fromEntries(Object.entries(draft[grid.id] as Record<string, unknown>).filter(([tool]) => next.includes(tool)))
      }
    }
    update(draft, q.id)
  }

  const setScore = (q: GridQuestion, rowId: string, dimId: string, n: number) => {
    const grid = { ...((answers[q.id] as Record<string, Record<string, number>>) ?? {}) }
    const row = { ...(grid[rowId] ?? {}) }
    if (row[dimId] === n) delete row[dimId]
    else row[dimId] = n
    grid[rowId] = row
    set(q.id, grid)
  }

  // Só as seções e perguntas à vista contam (a entrega some com o projeto em andamento).
  const sections = useMemo(() => form.sections.filter(s => sectionVisible(s, answers)), [form, answers])
  const visible = useMemo(() => visibleQuestions(form, answers), [form, answers])
  const answered = visible.filter(q => isAnswered(answers[q.id])).length
  // Numeração corrida da ficha, só das perguntas à vista.
  const numbers = new Map(visible.map((q, i) => [q.id, i + 1]))

  const focusQuestion = (id: string) => {
    const el = document.getElementById(`q-${id}`)
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el?.querySelector<HTMLElement>('input, textarea')?.focus({ preventScroll: true })
  }

  const restart = () => {
    setAnswers({})
    setErrors({})
    setSentAt(null)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (sending) return
    const missing = missingRequired(form, answers)
    if (missing.length) {
      setErrors(Object.fromEntries(missing.map(id => [id, 'Responda esta pergunta.'])))
      setFormError(missing.length === 1 ? 'Falta uma pergunta obrigatória.' : `Faltam ${missing.length} perguntas obrigatórias.`)
      focusQuestion(missing[0])
      return
    }
    const parsed = parseFeedback(form, answers)
    if (!parsed.ok) {
      if (parsed.field) { setErrors({ [parsed.field]: parsed.error }); focusQuestion(parsed.field) }
      setFormError(parsed.error)
      return
    }
    setSending(true)
    setFormError('')
    try {
      const res = await fetch('/api/beta/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ form: form.id, answers: parsed.answers }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (data.field) { setErrors({ [data.field]: data.error }); focusQuestion(data.field) }
        setFormError(data.error ?? 'Não foi possível enviar agora. Suas respostas continuam salvas nesta tela.')
        return
      }
      writeDraft(key, null)
      setSentAt(data.createdAt ?? new Date().toISOString())
      topRef.current?.scrollIntoView({ block: 'start' })
    } catch {
      setFormError('Sem conexão. Suas respostas continuam salvas nesta tela; tente de novo.')
    } finally {
      setSending(false)
    }
  }

  if (sentAt) {
    return (
      <div className={styles.page}>
        <div className={styles.wrap} ref={topRef}>
          <header className={`${styles.hero} ${styles.rise}`}>
            <p className={styles.eyebrow}>{form.name} · recebido em {longDate(sentAt)}</p>
            <h1 className={styles.title}>{form.thanks.title}<span>{form.thanks.subtitle}</span></h1>
            <p className={styles.lead}>{form.thanks.lead}</p>
            <div className={styles.actions}>
              <Link href="/app" className={styles.cta}>Voltar ao Dashboard <span aria-hidden="true">→</span></Link>
              <button type="button" className={styles.linkCta} onClick={restart}>{form.thanks.again}</button>
              <Link href="/app/feedback" className={styles.linkCta}>Ver as fichas</Link>
            </div>
          </header>
        </div>
      </div>
    )
  }

  return (
    <div className={styles.page}>
      <form className={styles.wrap} onSubmit={submit} noValidate>
        <header className={`${styles.hero} ${styles.rise}`} ref={topRef}>
          <Link href="/app/feedback" className={styles.back}><span aria-hidden="true">←</span> Fichas beta</Link>
          <p className={styles.eyebrow}>{form.eyebrow}</p>
          <h1 className={styles.title}>{form.title}<span>{form.subtitle}</span></h1>
          <p className={styles.lead}>
            {form.lead} Só as perguntas com <abbr title="obrigatória">*</abbr> são obrigatórias; o resto, responda se quiser.
          </p>
          {notes.length > 0 && (
            <ul className={styles.notes}>
              {notes.map(n => <li key={n}>{n}</li>)}
            </ul>
          )}
        </header>

        {sections.map((section, si) => (
          <section key={section.id} className={`${styles.ficha} ${styles.rise}`} aria-labelledby={`s-${section.id}`}>
            <div className={styles.fichaHead}>
              <span className={styles.fichaN}>{String(si + 1).padStart(2, '0')}</span>
              <h2 id={`s-${section.id}`}>{section.title}</h2>
              <p>{section.lead}</p>
            </div>
            <div className={styles.questions}>
              {section.questions.map(q => {
                const n = numbers.get(q.id)
                if (!n) return null
                return (
                  <QuestionBlock
                    key={q.id}
                    n={n}
                    q={q}
                    form={form}
                    answers={answers}
                    error={errors[q.id]}
                    folders={folders}
                    periodDays={periodDays}
                    onSet={set}
                    onToggle={toggle}
                    onScore={setScore}
                  />
                )
              })}
            </div>
          </section>
        ))}

        <div className={styles.bar}>
          <div className={styles.progress}>
            <div className={styles.track} role="progressbar" aria-label="Perguntas respondidas" aria-valuemin={0} aria-valuemax={visible.length} aria-valuenow={answered}>
              <div className={styles.fill} style={{ width: `${visible.length ? Math.round((answered / visible.length) * 100) : 0}%` }} />
            </div>
            <p aria-live="polite">{answered} de {visible.length} respondidas</p>
          </div>
          {formError && <p className={styles.formError} role="alert">{formError}</p>}
          <button type="submit" className={styles.cta} disabled={sending}>
            {sending ? 'Enviando…' : form.id === 'projeto' ? 'Enviar check-in' : 'Enviar ficha'} <span aria-hidden="true">→</span>
          </button>
        </div>
      </form>
    </div>
  )
}

type BlockProps = {
  n: number
  q: Question
  form: FeedbackFormDef
  answers: Draft
  error?: string
  folders: ProjectFolder[]
  periodDays: number
  onSet: (id: string, value: unknown) => void
  onToggle: (q: MultiQuestion, optionId: string) => void
  onScore: (q: GridQuestion, rowId: string, dimId: string, n: number) => void
}

function QuestionBlock({ n, q, form, answers, error, folders, periodDays, onSet, onToggle, onScore }: BlockProps) {
  const hintId = q.hint ? `h-${q.id}` : undefined
  const errorId = error ? `e-${q.id}` : undefined
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined

  return (
    <fieldset id={`q-${q.id}`} className={styles.q} data-error={error ? '' : undefined} aria-describedby={describedBy}>
      <legend className={styles.qLabel}>
        <span className={styles.qN} aria-hidden="true">{String(n).padStart(2, '0')}</span>
        <span>{q.label}{q.required && <abbr className={styles.req} title="obrigatória">*</abbr>}</span>
      </legend>
      {q.hint && <p id={hintId} className={styles.qHint}>{q.hint}</p>}
      {q.kind === 'single' && <Single q={q} value={answers[q.id]} onSet={onSet} />}
      {q.kind === 'multi' && <Multi q={q} value={asList(answers[q.id])} onToggle={onToggle} />}
      {(q.kind === 'single' || q.kind === 'multi') && q.options.some(o => o.id === OTHER) && (
        <OtherField q={q} answers={answers} onSet={onSet} />
      )}
      {q.kind === 'scale' && <Scale q={q} value={answers[q.id]} onSet={onSet} />}
      {q.kind === 'text' && <Text q={q} value={answers[q.id]} onSet={onSet} describedBy={describedBy} />}
      {q.kind === 'grid' && <Grid q={q} form={form} answers={answers} onScore={onScore} />}
      {q.kind === 'project' && <Project q={q} value={answers[q.id]} folders={folders} periodDays={periodDays} onSet={onSet} />}
      {error && <p id={errorId} className={styles.qError}>{error}</p>}
    </fieldset>
  )
}

function Single({ q, value, onSet }: { q: SingleQuestion; value: unknown; onSet: BlockProps['onSet'] }) {
  return (
    <div className={styles.chips}>
      {q.options.map(o => (
        <label key={o.id} className={styles.chip}>
          <input type="radio" name={q.id} value={o.id} checked={value === o.id} onChange={() => onSet(q.id, o.id)} />
          <span>{o.label}</span>
        </label>
      ))}
    </div>
  )
}

function Multi({ q, value, onToggle }: { q: MultiQuestion; value: string[]; onToggle: BlockProps['onToggle'] }) {
  const full = !!q.max && value.length >= q.max
  return (
    <>
      <div className={styles.chips}>
        {q.options.map(o => {
          const on = value.includes(o.id)
          return (
            <label key={o.id} className={styles.chip} data-disabled={full && !on ? '' : undefined}>
              <input type="checkbox" name={q.id} value={o.id} checked={on} disabled={full && !on} onChange={() => onToggle(q, o.id)} />
              <span>{o.label}</span>
            </label>
          )
        })}
      </div>
      {q.max && <p className={styles.count}>{value.length} de {q.max}</p>}
    </>
  )
}

function OtherField({ q, answers, onSet }: { q: SingleQuestion | MultiQuestion; answers: Draft; onSet: BlockProps['onSet'] }) {
  const picked = answers[q.id]
  const on = Array.isArray(picked) ? picked.includes(OTHER) : picked === OTHER
  if (!on) return null
  const k = otherKey(q.id)
  return (
    <input
      className={styles.other}
      type="text"
      aria-label="Qual?"
      placeholder="Qual?"
      maxLength={OTHER_MAX}
      value={typeof answers[k] === 'string' ? (answers[k] as string) : ''}
      onChange={e => onSet(k, e.target.value)}
    />
  )
}

function Scale({ q, value, onSet }: { q: ScaleQuestion; value: unknown; onSet: BlockProps['onSet'] }) {
  const points = Array.from({ length: q.max - q.min + 1 }, (_, i) => q.min + i)
  return (
    <div className={styles.scale} style={{ '--points': points.length } as React.CSSProperties}>
      <div className={styles.scaleRow}>
        {points.map(p => (
          <label key={p} className={styles.point}>
            <input type="radio" name={q.id} value={p} checked={value === p} onChange={() => onSet(q.id, p)} aria-label={`${p}${p === q.min ? ` (${q.minLabel})` : p === q.max ? ` (${q.maxLabel})` : ''}`} />
            <span aria-hidden="true">{p}</span>
          </label>
        ))}
      </div>
      <div className={styles.scaleEnds} aria-hidden="true">
        <span>{q.minLabel}</span>
        <span>{q.maxLabel}</span>
      </div>
    </div>
  )
}

function Text({ q, value, onSet, describedBy }: { q: TextQuestion; value: unknown; onSet: BlockProps['onSet']; describedBy?: string }) {
  const text = typeof value === 'string' ? value : ''
  return (
    <div className={styles.textWrap}>
      <textarea
        className={styles.text}
        rows={q.rows ?? 3}
        maxLength={q.maxLength}
        placeholder={q.placeholder}
        value={text}
        aria-label={q.label}
        aria-describedby={describedBy}
        onChange={e => onSet(q.id, e.target.value)}
      />
      {text.length > q.maxLength * 0.8 && <p className={styles.count}>{text.length} de {q.maxLength}</p>}
    </div>
  )
}

function Grid({ q, form, answers, onScore }: { q: GridQuestion; form: FeedbackFormDef; answers: Draft; onScore: BlockProps['onScore'] }) {
  const from = questionIn(form, q.from)
  const rows = from && 'options' in from ? from.options.filter(o => asList(answers[q.from]).includes(o.id)) : []
  const grid = (answers[q.id] as Record<string, Record<string, number>> | undefined) ?? {}
  const points = Array.from({ length: q.max - q.min + 1 }, (_, i) => q.min + i)
  return (
    <div className={styles.grid}>
      <div className={styles.gridHead} aria-hidden="true">
        <span />
        {q.dims.map(d => <span key={d.id}><strong>{d.label}</strong>{d.hint}</span>)}
      </div>
      {rows.map(row => (
        <div key={row.id} className={styles.gridRow}>
          <span className={styles.gridName}>{row.label}</span>
          {q.dims.map(d => (
            <div key={d.id} className={styles.gridCell} role="radiogroup" aria-label={`${row.label}: ${d.label}`}>
              <span className={styles.gridDim} aria-hidden="true">{d.label}</span>
              <div className={styles.dots}>
                {points.map(p => {
                  const on = grid[row.id]?.[d.id] === p
                  return (
                    <label key={p} className={styles.dot}>
                      <input
                        type="radio"
                        name={`${q.id}-${row.id}-${d.id}`}
                        value={p}
                        checked={on}
                        onChange={() => onScore(q, row.id, d.id, p)}
                        // Clicar de novo na nota marcada apaga (radio não dispara onChange nesse caso).
                        onClick={() => { if (on) onScore(q, row.id, d.id, p) }}
                        aria-label={String(p)}
                      />
                      <span aria-hidden="true">{p}</span>
                    </label>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

/** Acima disso, a lista de pastas ganha a busca. */
const SEARCH_FROM = 8

const imagesLabel = (n: number, days: number) =>
  n === 0 ? `nenhuma imagem nos últimos ${days} dias` : `${n} ${n === 1 ? 'imagem' : 'imagens'} nos últimos ${days} dias`

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** O projeto: uma pasta do Histórico (as mais usadas no período primeiro) ou um nome escrito. */
function Project({ q, value, folders, periodDays, onSet }: {
  q: ProjectQuestion
  value: unknown
  folders: ProjectFolder[]
  periodDays: number
  onSet: BlockProps['onSet']
}) {
  const [query, setQuery] = useState('')
  const current = value && typeof value === 'object' ? value as ProjectAnswer : null
  // Sem pastas no Histórico, o nome escrito é o único caminho.
  const typing = folders.length === 0 || (!!current && !current.folderId)
  // Pastas da equipe: cada uma diz de quem é (as da própria pessoa, "Você"), e a busca acha pelo nome dela também.
  const team = folders.some(f => f.owner)
  const meta = (f: ProjectFolder) => team ? `${f.owner ?? 'Você'} · ${imagesLabel(f.imagesPeriod, periodDays)}` : imagesLabel(f.imagesPeriod, periodDays)
  const needle = fold(query.trim())
  const shown = needle ? folders.filter(f => fold(`${f.name} ${f.owner ?? ''}`).includes(needle)) : folders

  return (
    <div className={styles.project}>
      {folders.length > SEARCH_FROM && (
        <input
          className={styles.other}
          type="search"
          aria-label="Buscar pasta"
          placeholder={team ? 'Buscar pasta ou pessoa' : 'Buscar pasta'}
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
      )}
      {folders.length > 0 && (
        <div className={styles.folders}>
          {shown.map(f => (
            <label key={f.id} className={styles.folder}>
              <input
                type="radio"
                name={q.id}
                value={f.id}
                checked={current?.folderId === f.id}
                onChange={() => onSet(q.id, { folderId: f.id, name: f.name })}
              />
              <span className={styles.mark} aria-hidden="true" />
              <span className={styles.folderName}>{f.name}</span>
              <span className={styles.folderMeta}>{meta(f)}</span>
            </label>
          ))}
          {shown.length === 0 && <p className={styles.folderEmpty}>Nenhuma pasta com esse nome.</p>}
        </div>
      )}
      {folders.length > 0 && (
        // Fora da rolagem: com muitas pastas, a saída "sem pasta" continua à vista.
        <div className={styles.foldersAfter}>
          <label className={styles.folder}>
            <input
              type="radio"
              name={q.id}
              value=""
              checked={typing}
              onChange={() => onSet(q.id, { folderId: null, name: '' })}
            />
            <span className={styles.mark} aria-hidden="true" />
            <span className={styles.folderName}>Não está numa pasta</span>
            <span className={styles.folderMeta}>escrever o nome</span>
          </label>
        </div>
      )}
      {typing && (
        <input
          className={styles.other}
          type="text"
          aria-label="Nome do projeto"
          placeholder={folders.length ? 'Nome do projeto' : 'Nome do projeto (ainda não há pastas no Histórico)'}
          maxLength={PROJECT_NAME_MAX}
          value={current?.name ?? ''}
          onChange={e => onSet(q.id, { folderId: null, name: e.target.value })}
        />
      )}
    </div>
  )
}
