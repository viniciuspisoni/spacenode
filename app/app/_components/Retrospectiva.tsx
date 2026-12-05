'use client'

// Retrospectiva do ano em cartões de tela cheia, no formato de stories (o "Wrapped"),
// na identidade do 3.0. Abre sozinha nos primeiros acessos da conta ao 3.0 (até
// MAX_AUTO_OPENS vezes, ou até a pessoa chegar ao último cartão) e fica no link
// "Sua retrospectiva" de "Sua conta" até RETRO_UNTIL. Os números vêm de
// /api/users/me/retrospectiva, buscados só quando a retrospectiva vai abrir.
// "Já vi" mora no localStorage: sem migration, e rever em outro aparelho não faz mal.

import {
  useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore,
  type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { track } from '@/lib/analytics/client'
import { RETRO_MIN_RENDERS, RETRO_YEAR, type RetroTool, type Retrospectiva as RetroData } from '@/lib/retrospectiva'
import styles from '../Retrospectiva.module.css'

const STORAGE_KEY = `spn:retro-${RETRO_YEAR}:v1`
const MAX_AUTO_OPENS = 2
/** Segurar mais que isso pausa; menos é um toque (avança ou volta). */
const HOLD_MS = 180

type CardId = 'intro' | 'first' | 'total' | 'month' | 'tools' | 'final'

const DURATION: Record<CardId, number> = {
  intro: 5000,
  first: 6000,
  total: 7000,
  month: 7500,
  tools: 7000,
  final: 6000,
}

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
const MONTH_INITIALS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D']

const TOOL_LABEL: Record<RetroTool, string> = {
  renderizar: 'Renderizar',
  ampliar: 'Ampliar',
  animar: 'Animar',
  apresentar: 'Apresentar',
}
/** As que valem o convite "falta experimentar" quando ficaram em zero. */
const NUDGE_TOOLS: RetroTool[] = ['ampliar', 'animar']

const num = (n: number) => n.toLocaleString('pt-BR')

const longDate = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Sao_Paulo' }).format(new Date(iso))

/** 'AAAA-MM-DD' (já no dia de Brasília) → '23 de setembro'. */
const dayLabel = (date: string) => {
  const [, m, d] = date.split('-').map(Number)
  return `${d} de ${MONTHS[m - 1].toLowerCase()}`
}

const andList = (items: string[]) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}`

// ── Persistência ──────────────────────────────────────

type Seen = { opens: number; done: boolean }

function readSeen(): Seen {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Seen> | null
    if (v && typeof v.opens === 'number') return { opens: v.opens, done: !!v.done }
  } catch { /* storage bloqueado ou valor velho: começa do zero */ }
  return { opens: 0, done: false }
}

function writeSeen(next: Partial<Seen>) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readSeen(), ...next })) } catch { /* sem storage: abre de novo, sem dano */ }
}

// ── Utilidades de movimento ───────────────────────────

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)'
function subscribeReduced(cb: () => void) {
  const mq = window.matchMedia(REDUCED_QUERY)
  mq.addEventListener('change', cb)
  return () => mq.removeEventListener('change', cb)
}
const useReducedMotion = () =>
  useSyncExternalStore(subscribeReduced, () => window.matchMedia(REDUCED_QUERY).matches, () => false)

/** Conta de 0 até o alvo (ease-out). Parado, mostra o alvo direto. */
function useCountUp(target: number, run: boolean, ms = 1400) {
  const [value, setValue] = useState(0)
  useEffect(() => {
    if (!run) return
    let raf = 0
    const t0 = performance.now()
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / ms)
      setValue(Math.round(target * (1 - Math.pow(1 - p, 3))))
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, run, ms])
  return run ? value : target
}

const delay = (ms: number) => ({ '--d': `${ms}ms` }) as CSSProperties

function preload(d: RetroData) {
  for (const url of [d.first?.url, ...d.mosaic]) {
    if (!url) continue
    const img = new Image()
    img.decoding = 'async'
    img.src = url
  }
}

function deckOf(d: RetroData): CardId[] {
  const deck: CardId[] = ['intro']
  if (d.first) deck.push('first')
  deck.push('total')
  if (d.topMonth !== null) deck.push('month')
  deck.push('tools', 'final')
  return deck
}

// ── Gatilho + abertura automática ─────────────────────

export interface RetrospectivaProps {
  /** O servidor já conferiu 3.0, prazo, mínimo de imagens e o tour de boas-vindas. */
  autoOpen: boolean
  firstName: string
  /** Motor padrão do 3.0, para o último cartão. */
  engineName: string
  className?: string
}

type Status = 'idle' | 'loading' | 'error' | 'empty'

export default function Retrospectiva({ autoOpen, firstName, engineName, className }: RetrospectivaProps) {
  const [data, setData] = useState<RetroData | null>(null)
  const [status, setStatus] = useState<Status>('idle')
  const [open, setOpen] = useState(false)
  const dataRef = useRef<RetroData | null>(null)

  const load = useCallback(async (): Promise<RetroData | null> => {
    if (dataRef.current) return dataRef.current
    setStatus('loading')
    try {
      const res = await fetch('/api/users/me/retrospectiva', { cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const d = (await res.json()) as RetroData
      dataRef.current = d
      setData(d)
      const enough = d.total >= RETRO_MIN_RENDERS
      setStatus(enough ? 'idle' : 'empty')
      if (enough) preload(d)
      return d
    } catch {
      setStatus('error')
      return null
    }
  }, [])

  useEffect(() => {
    if (!autoOpen) return
    const seen = readSeen()
    if (seen.done || seen.opens >= MAX_AUTO_OPENS) return
    let cancelled = false
    // Deixa o dashboard entrar primeiro; a retrospectiva vem logo depois.
    const timer = window.setTimeout(async () => {
      const d = await load()
      if (cancelled || !d) return
      if (d.total < RETRO_MIN_RENDERS) { writeSeen({ done: true }); return }
      writeSeen({ opens: seen.opens + 1 })
      track('cta_clicked', { cta: 'retro_2026_open', source: 'auto' })
      setOpen(true)
    }, 900)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [autoOpen, load])

  const onTrigger = async () => {
    const d = await load()
    if (!d || d.total < RETRO_MIN_RENDERS) return
    track('cta_clicked', { cta: 'retro_2026_open', source: 'link' })
    setOpen(true)
  }

  const onClose = useCallback((card: CardId, index: number, total: number) => {
    setOpen(false)
    if (index < total - 1) track('cta_clicked', { cta: 'retro_2026_skip', card, index })
  }, [])

  if (status === 'empty') return null

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={onTrigger}
        aria-haspopup="dialog"
        aria-busy={status === 'loading'}
        disabled={status === 'loading'}
      >
        {status === 'loading' ? 'Abrindo…' : status === 'error' ? 'Não abriu. Tentar de novo' : `Sua retrospectiva ${RETRO_YEAR}`}
        <span aria-hidden="true">→</span>
      </button>
      {open && data && createPortal(
        <Player data={data} firstName={firstName} engineName={engineName} onClose={onClose} />,
        document.body,
      )}
    </>
  )
}

// ── Player ────────────────────────────────────────────

interface PlayerProps {
  data: RetroData
  firstName: string
  engineName: string
  onClose: (card: CardId, index: number, total: number) => void
}

function Player({ data, firstName, engineName, onClose }: PlayerProps) {
  const deck = useMemo(() => deckOf(data), [data])
  const [index, setIndex] = useState(0)
  // Reinicia a barra e as animações do cartão atual (voltar no primeiro cartão).
  const [run, setRun] = useState(0)
  const [paused, setPaused] = useState(false)
  const [held, setHeld] = useState(false)
  const [hidden, setHidden] = useState(false)
  const reduced = useReducedMotion()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const press = useRef<{ t: number; x: number } | null>(null)
  const holdTimer = useRef(0)

  const card = deck[index]
  const last = deck.length - 1
  const stopped = paused || held || hidden

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) {
      dialog.showModal()
      // O foco fica no próprio diálogo (setas e Esc funcionam), não no botão de pausa.
      dialog.focus()
    }
    return () => { if (dialog?.open) dialog.close() }
  }, [])

  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  useEffect(() => {
    if (index !== last) return
    writeSeen({ done: true })
    track('cta_clicked', { cta: 'retro_2026_complete' })
  }, [index, last])

  const next = useCallback(() => {
    setIndex(i => Math.min(last, i + 1))
    setRun(r => r + 1)
  }, [last])
  const prev = useCallback(() => {
    setIndex(i => Math.max(0, i - 1))
    setRun(r => r + 1)
  }, [])
  const close = useCallback(() => onClose(card, index, deck.length), [onClose, card, index, deck.length])

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); if (index < last) next() }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); prev() }
    else if (e.key === ' ' && !(e.target as HTMLElement).closest('a, button')) { e.preventDefault(); setPaused(p => !p) }
  }

  // Toque curto: um terço da esquerda volta, o resto avança. Segurar pausa.
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('a, button')) return
    press.current = { t: performance.now(), x: e.clientX }
    window.clearTimeout(holdTimer.current)
    holdTimer.current = window.setTimeout(() => setHeld(true), HOLD_MS)
  }
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current
    press.current = null
    window.clearTimeout(holdTimer.current)
    setHeld(false)
    if (!p || performance.now() - p.t >= HOLD_MS) return
    const rect = e.currentTarget.getBoundingClientRect()
    if (p.x - rect.left < rect.width / 3) prev()
    else if (index < last) next()
  }
  const onPointerCancel = () => {
    press.current = null
    window.clearTimeout(holdTimer.current)
    setHeld(false)
  }

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-label={`Sua retrospectiva ${data.year}`}
      tabIndex={-1}
      onCancel={e => { e.preventDefault(); close() }}
      onKeyDown={onKeyDown}
    >
      <button type="button" className={`${styles.nav} ${styles.navPrev}`} onClick={prev} disabled={index === 0} aria-label="Cartão anterior">
        <span aria-hidden="true">←</span>
      </button>

      <div
        className={styles.stage}
        data-paused={stopped || undefined}
        data-card={card}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={onPointerCancel}
        onContextMenu={e => e.preventDefault()}
      >
        <div className={styles.top}>
          <div className={styles.segs} aria-hidden="true">
            {deck.map((c, i) => (
              <span key={c} className={styles.seg}>
                {i < index && <i className={styles.segFull} />}
                {i === index && (
                  <i
                    key={run}
                    className={reduced ? styles.segFull : styles.segRun}
                    style={{ animationDuration: `${DURATION[c]}ms`, animationPlayState: stopped ? 'paused' : 'running' }}
                    onAnimationEnd={reduced || i === last ? undefined : next}
                  />
                )}
              </span>
            ))}
          </div>
          <div className={styles.bar}>
            <p className={styles.brand}>SpaceNode <span>Retrospectiva {data.year}</span></p>
            <div className={styles.controls}>
              <button
                type="button"
                className={styles.icon}
                onClick={() => setPaused(p => !p)}
                aria-pressed={paused}
                aria-label={paused ? 'Continuar' : 'Pausar'}
                hidden={reduced}
              >
                {paused
                  ? <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5v9l7-4.5z" fill="currentColor" /></svg>
                  : <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5v9M11 3.5v9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>}
              </button>
              <button type="button" className={styles.icon} onClick={close} aria-label="Fechar retrospectiva">
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
              </button>
            </div>
          </div>
        </div>

        <section
          key={`${index}-${run}`}
          className={styles.card}
          aria-roledescription="cartão"
          aria-label={`${index + 1} de ${deck.length}`}
        >
          {card === 'intro' && <IntroCard data={data} firstName={firstName} />}
          {card === 'first' && data.first && <FirstCard first={data.first} />}
          {card === 'total' && <TotalCard data={data} reduced={reduced} />}
          {card === 'month' && <MonthCard data={data} />}
          {card === 'tools' && <ToolsCard data={data} />}
          {card === 'final' && <FinalCard engineName={engineName} onBack={close} />}
        </section>
      </div>

      <button type="button" className={`${styles.nav} ${styles.navNext}`} onClick={next} disabled={index === last} aria-label="Próximo cartão">
        <span aria-hidden="true">→</span>
      </button>
    </dialog>
  )
}

// ── Cartões ───────────────────────────────────────────

function IntroCard({ data, firstName }: { data: RetroData; firstName: string }) {
  return (
    <div className={`${styles.body} ${styles.bodySplit}`}>
      <p className={styles.yearMark} aria-hidden="true">
        {String(data.year).split('').map((ch, i) => <span key={i} className={styles.in} style={delay(120 + i * 90)}>{ch}</span>)}
        <i className={styles.rule} style={delay(620)} />
      </p>
      <div>
        <p className={`${styles.eyebrow} ${styles.in}`} style={delay(700)}>Retrospectiva {data.year}</p>
        <h2 className={styles.title}>
          <span className={styles.in} style={delay(820)}>{firstName}, este foi o seu {data.year}.</span>
          <span className={`${styles.titleMute} ${styles.in}`} style={delay(1000)}>Antes da 3.0, um olhar no que você criou.</span>
        </h2>
      </div>
    </div>
  )
}

function FirstCard({ first }: { first: NonNullable<RetroData['first']> }) {
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className={styles.cover} src={first.url} alt="Seu primeiro render na SpaceNode" draggable={false} />
      <div className={styles.coverShade} />
      <div className={styles.body}>
        <p className={`${styles.eyebrow} ${styles.in}`} style={delay(300)}>Onde tudo começou</p>
        <h2 className={styles.title}>
          <span className={styles.in} style={delay(420)}>{longDate(first.created_at)}.</span>
          <span className={`${styles.titleMute} ${styles.in}`} style={delay(600)}>Seu primeiro render na SpaceNode.</span>
        </h2>
      </div>
    </>
  )
}

function TotalCard({ data, reduced }: { data: RetroData; reduced: boolean }) {
  const count = useCountUp(data.total, !reduced)
  const tiles = data.mosaic.length >= 3 ? data.mosaic : []
  return (
    <div className={`${styles.body} ${styles.bodySplit}`}>
      {tiles.length > 0 ? (
        <ul className={styles.mosaic} aria-hidden="true">
          {tiles.map((url, i) => (
            <li key={url} className={styles.tile} style={delay(200 + i * 110)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt="" draggable={false} />
            </li>
          ))}
        </ul>
      ) : <span />}
      <div>
        <p className={`${styles.eyebrow} ${styles.in}`} style={delay(150)}>Em {data.year}</p>
        <p
          className={`${styles.huge} ${styles.in}`}
          // O tamanho cabe o número final inteiro na largura do cartão (5 dígitos ainda cabem).
          style={{ ...delay(250), '--len': num(data.total).length } as CSSProperties}
          aria-label={num(data.total)}
        >
          {num(count)}
        </p>
        <h2 className={styles.title}>
          <span className={styles.in} style={delay(500)}>imagens criadas.</span>
          {data.nodes > 0 && (
            <span className={`${styles.titleMute} ${styles.in}`} style={delay(700)}>{num(data.nodes)} nodes viraram projeto.</span>
          )}
        </h2>
      </div>
    </div>
  )
}

function MonthCard({ data }: { data: RetroData }) {
  const top = data.topMonth!
  const max = Math.max(1, ...data.months)
  const count = data.months[top]
  return (
    <div className={`${styles.body} ${styles.bodySplit} ${styles.blue}`}>
      <div className={styles.bars} aria-hidden="true">
        {data.months.map((n, i) => (
          <span key={i} className={`${styles.barCol} ${i === top ? styles.barTop : ''}`}>
            <span className={styles.barTrack}>
              <i style={{ ...delay(150 + i * 60), height: `${Math.max(n > 0 ? 4 : 1.5, (n / max) * 100)}%` }} />
            </span>
            <b>{MONTH_INITIALS[i]}</b>
          </span>
        ))}
      </div>
      <div>
        <p className={`${styles.eyebrow} ${styles.in}`} style={delay(700)}>Seu mês</p>
        <h2 className={styles.title}>
          <span className={styles.in} style={delay(820)}>{MONTHS[top]}.</span>
          <span className={`${styles.titleMute} ${styles.in}`} style={delay(1000)}>
            {num(count)} {count === 1 ? 'imagem' : 'imagens'}. O mês mais intenso do ano.
          </span>
        </h2>
        {data.topDay && data.topDay.count >= 2 && (
          <p className={`${styles.note} ${styles.in}`} style={delay(1300)}>
            Dia recorde: {dayLabel(data.topDay.date)}, com {num(data.topDay.count)} imagens.
          </p>
        )}
      </div>
    </div>
  )
}

function ToolsCard({ data }: { data: RetroData }) {
  const used = (Object.keys(data.tools) as RetroTool[])
    .filter(t => data.tools[t] > 0)
    .sort((a, b) => data.tools[b] - data.tools[a])
  const max = Math.max(1, ...used.map(t => data.tools[t]))
  const untried = NUDGE_TOOLS.filter(t => data.tools[t] === 0).map(t => TOOL_LABEL[t])
  return (
    <div className={`${styles.body} ${styles.bodySplit}`}>
      <div>
        <p className={`${styles.eyebrow} ${styles.in}`} style={delay(150)}>Suas ferramentas</p>
        <h2 className={styles.title}>
          <span className={styles.in} style={delay(260)}>Seu forte: {TOOL_LABEL[used[0] ?? 'renderizar']}.</span>
        </h2>
      </div>
      <div>
        <ol className={styles.tools}>
          {used.map((t, i) => (
            <li key={t} className={`${styles.toolRow} ${styles.in}`} style={delay(500 + i * 140)}>
              <span className={styles.toolN}>{String(i + 1).padStart(2, '0')}</span>
              <span className={styles.toolName}>{TOOL_LABEL[t]}</span>
              <span className={styles.toolCount}>{num(data.tools[t])}</span>
              <i className={styles.toolBar} style={{ ...delay(700 + i * 140), width: `${(data.tools[t] / max) * 100}%` }} />
            </li>
          ))}
        </ol>
        {untried.length > 0 && (
          <p className={`${styles.note} ${styles.in}`} style={delay(700 + used.length * 140)}>
            Falta experimentar: {andList(untried)}.
          </p>
        )}
      </div>
    </div>
  )
}

function FinalCard({ engineName, onBack }: { engineName: string; onBack: () => void }) {
  return (
    <div className={`${styles.body} ${styles.bodySplit}`}>
      <p className={styles.yearMark} aria-hidden="true">
        {'3.0'.split('').map((ch, i) => <span key={i} className={styles.in} style={delay(120 + i * 90)}>{ch}</span>)}
        <i className={styles.rule} style={delay(520)} />
      </p>
      <div>
        <p className={`${styles.eyebrow} ${styles.in}`} style={delay(600)}>E agora</p>
        <h2 className={styles.title}>
          <span className={styles.in} style={delay(720)}>Chegou a 3.0.</span>
          <span className={`${styles.titleMute} ${styles.in}`} style={delay(900)}>
            Mesma geometria, render novo. O próximo já sai no {engineName}.
          </span>
        </h2>
        <div className={`${styles.actions} ${styles.in}`} style={delay(1150)}>
          {/* Só aparece para quem tem o 3.0: vai direto, sem o redirect do /app/generate. */}
          <Link
            href="/app/renderizar-3"
            className={styles.cta}
            onClick={() => track('cta_clicked', { cta: 'retro_2026_render' })}
          >
            Renderizar no 3.0 <span aria-hidden="true">→</span>
          </Link>
          <button type="button" className={styles.linkCta} onClick={onBack}>Voltar ao dashboard</button>
        </div>
      </div>
    </div>
  )
}
