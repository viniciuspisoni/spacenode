'use client'

// ── "Como usar" 3.0 — as caixinhas ───────────────────────────────────────────
//
// Um <dialog> modal do tamanho da janela, transparente: dentro dele, o
// destaque (um recorte com sombra que escurece o resto da tela) em volta do
// elemento real e a caixa do passo, com seta apontando para ele. O modal
// prende o foco, Esc fecha e o resto do app fica inerte enquanto o tour roda.
//
// Conteúdo e regras: lib/onboarding/tour.ts. Casco (abrir, pausar para o
// Nodi, gravar a conclusão): WelcomeTour.tsx. Estilos: GuidedTour.module.css,
// nos tokens do 3.0 (os mesmos do dashboard e da sidebar).

import { useCallback, useEffect, useRef, useState } from 'react'
import NodiAvatar from '@/components/nodi/NodiAvatar'
import { ONBOARDING_PATHS, type OnboardingSource } from '@/lib/onboarding'
import {
  SIDEBAR_TOUR_EXPAND_EVENT, placeCard, stepCounter, unionBox,
  type Box, type CardLayout, type TourStep,
} from '@/lib/onboarding/tour'
import styles from './GuidedTour.module.css'

/** Folga do destaque em volta do alvo. */
const SPOT_PAD = 6
/** Depois de trocar de passo, segue medindo enquanto a sidebar abre ou fecha (0,34 s). */
const SETTLE_MS = 900

const PATH_ENTRIES = Object.entries(ONBOARDING_PATHS) as [OnboardingSource, typeof ONBOARDING_PATHS[OnboardingSource]][]

interface GuidedTourProps {
  steps: TourStep[]
  index: number
  onIndex: (index: number) => void
  /** × ou Esc: fecha onde estiver. */
  onDismiss: (step: TourStep) => void
  /** Último passo: caminho escolhido. */
  onStart: (source: OnboardingSource) => void
  /** Último passo: "Explorar por conta própria". */
  onExplore: () => void
  onSourceSelected: (source: OnboardingSource) => void
  /** Presentes só com o Nodi ligado. */
  onAskNodi?: (step: TourStep) => void
  onOpenNodi?: () => void
}

type Spot = Box & { round: boolean }

function measureTargets(step: TourStep): Spot | null {
  if (!step.targets.length) return null
  const elements = step.targets.flatMap(target =>
    Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${target}"]`)))
  const box = unionBox(elements.map(el => {
    const r = el.getBoundingClientRect()
    return { top: r.top, left: r.left, width: r.width, height: r.height }
  }))
  if (!box) return null
  // Alvo redondo (o botão do Nodi) ganha destaque redondo.
  const only = elements.length === 1 ? elements[0] : null
  const round = !!only && parseFloat(getComputedStyle(only).borderTopLeftRadius) >= Math.min(box.width, box.height) / 2 - 1
  // Folga em volta, sem passar da janela (os itens da sidebar encostam na borda).
  const vw = window.innerWidth
  const vh = window.innerHeight
  const left = Math.max(4, box.left - SPOT_PAD)
  const top = Math.max(4, box.top - SPOT_PAD)
  const right = Math.min(vw - 4, box.left + box.width + SPOT_PAD)
  const bottom = Math.min(vh - 4, box.top + box.height + SPOT_PAD)
  if (right <= left || bottom <= top) return null
  return { top, left, width: right - left, height: bottom - top, round }
}

const sameSpot = (a: Spot | null, b: Spot | null) =>
  a === b || (!!a && !!b && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height && a.round === b.round)

const sameLayout = (a: CardLayout, b: CardLayout) =>
  a.placement === b.placement && a.top === b.top && a.left === b.left && a.arrow === b.arrow

export default function GuidedTour({
  steps, index, onIndex, onDismiss, onStart, onExplore, onSourceSelected, onAskNodi, onOpenNodi,
}: GuidedTourProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const cardRef = useRef<HTMLElement>(null)
  const primaryRef = useRef<HTMLButtonElement>(null)
  const pathsRef = useRef<HTMLDivElement>(null)
  const [spot, setSpot] = useState<Spot | null>(null)
  const [layout, setLayout] = useState<CardLayout | null>(null)
  const [source, setSource] = useState<OnboardingSource | null>(null)

  const step = steps[Math.min(index, steps.length - 1)]
  const isFirst = index === 0
  const isLast = index === steps.length - 1
  const path = source ? ONBOARDING_PATHS[source] : null

  // Modal nativo: abre ao montar; ao desmontar, close() devolve o foco a quem abriu.
  // `closing` separa esse fechamento nosso (pausa para o Nodi, fim do tour) do
  // fechamento pelo navegador, que conta como dispensar. O evento close chega
  // depois (tarefa); se o modal já reabriu (efeito duplo do modo dev), não vale.
  const closing = useRef(false)
  useEffect(() => {
    const dialog = dialogRef.current
    closing.current = false
    if (dialog && !dialog.open) dialog.showModal()
    return () => {
      closing.current = true
      if (dialog?.open) dialog.close()
    }
  }, [])

  // A sidebar fica aberta nos passos que apontam para ela.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(SIDEBAR_TOUR_EXPAND_EVENT, { detail: !!step.sidebar }))
  }, [step.sidebar])
  useEffect(() => () => {
    window.dispatchEvent(new CustomEvent(SIDEBAR_TOUR_EXPAND_EVENT, { detail: false }))
  }, [])

  const update = useCallback(() => {
    const card = cardRef.current
    if (!card) return
    const nextSpot = measureTargets(step)
    const next = placeCard(
      nextSpot,
      { width: card.offsetWidth, height: card.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    )
    setSpot(prev => (sameSpot(prev, nextSpot) ? prev : nextSpot))
    setLayout(prev => (prev && sameLayout(prev, next) ? prev : next))
  }, [step])

  // Mede a cada troca de passo e enquanto a sidebar anima; depois, só em resize
  // da janela ou da própria caixa (escolha do caminho muda a altura).
  useEffect(() => {
    for (const target of step.targets) {
      document.querySelector(`[data-tour="${target}"]`)?.scrollIntoView({ block: 'nearest' })
    }
    let frame = 0
    const until = performance.now() + SETTLE_MS
    const tick = () => {
      update()
      if (performance.now() < until) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    window.addEventListener('resize', update)
    const observer = new ResizeObserver(() => update())
    if (cardRef.current) observer.observe(cardRef.current)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', update)
      observer.disconnect()
    }
  }, [step, update])

  // Foco no botão principal a cada passo: Enter avança, Tab chega ao resto. No último,
  // o principal começa desabilitado; o foco vai para a primeira escolha.
  useEffect(() => {
    const target = step.kind === 'start'
      ? pathsRef.current?.querySelector('button')
      : primaryRef.current
    target?.focus({ preventScroll: true })
  }, [step.id, step.kind])

  const goNext = useCallback(() => { if (!isLast) onIndex(index + 1) }, [isLast, index, onIndex])
  const goBack = useCallback(() => { if (!isFirst) onIndex(index - 1) }, [isFirst, index, onIndex])

  const onKeyDown = (e: React.KeyboardEvent<HTMLDialogElement>) => {
    // As setas dentro do comparador do exemplo são dele.
    const tag = (e.target as HTMLElement).tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA') return
    if (e.key === 'ArrowRight') { e.preventDefault(); goNext() }
    if (e.key === 'ArrowLeft') { e.preventDefault(); goBack() }
  }

  const cardStyle = layout
    ? { top: layout.top, left: layout.left, '--arrow': layout.arrow === null ? undefined : `${layout.arrow}px` } as React.CSSProperties
    : undefined

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby="tour-title"
      aria-describedby="tour-text"
      onCancel={e => { e.preventDefault(); onDismiss(step) }}
      // O navegador pode fechar o modal sem cancel (Esc repetido no Chrome): conta como fechar.
      onClose={e => { if (!closing.current && !e.currentTarget.open) onDismiss(step) }}
      onKeyDown={onKeyDown}
    >
      <div
        className={styles.spot}
        data-empty={spot ? undefined : true}
        style={spot ? { top: spot.top, left: spot.left, width: spot.width, height: spot.height, borderRadius: spot.round ? '50%' : undefined } : undefined}
        aria-hidden="true"
      />

      <section
        ref={cardRef}
        className={styles.card}
        data-kind={step.kind ?? 'step'}
        data-placement={layout?.placement ?? 'center'}
        data-ready={layout ? true : undefined}
        style={cardStyle}
      >
        {layout && layout.placement !== 'center' && <span className={styles.arrow} aria-hidden="true" />}

        <div className={styles.inner}>
          <div className={styles.head}>
            <p className={styles.eyebrow}>
              <span className={styles.count}>{stepCounter(index, steps.length)}</span>
              <span>{step.where}</span>
            </p>
            <button type="button" className={styles.close} aria-label="Fechar o passo a passo" onClick={() => onDismiss(step)}>
              <svg width="12" height="12" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
            </button>
          </div>

          {step.kind === 'intro' && <DemoCompare />}

          <h2 id="tour-title" className={styles.title}>{step.title}</h2>
          <p id="tour-text" className={styles.text}>{step.text}</p>
          <p className={styles.srOnly} aria-live="polite">{`Passo ${index + 1} de ${steps.length}: ${step.title}`}</p>

          {step.kind === 'intro' && (
            <ol className={styles.tempos} aria-label="Os três tempos de um render">
              <li><span>01</span><strong>Envie.</strong><small>O print do modelo.</small></li>
              <li><span>02</span><strong>Ajuste.</strong><small>Só o que precisar.</small></li>
              <li><span>03</span><strong>Gere.</strong><small>Compare e siga.</small></li>
            </ol>
          )}

          {step.kind === 'start' && (
            <div ref={pathsRef} className={styles.paths} role="group" aria-label="Escolha seu ponto de partida">
              {PATH_ENTRIES.map(([key, item], i) => (
                <button
                  key={key}
                  type="button"
                  className={styles.path}
                  aria-pressed={source === key}
                  onClick={() => { setSource(key); onSourceSelected(key) }}
                >
                  <span className={styles.pathN}>{String(i + 1).padStart(2, '0')}</span>
                  <span className={styles.pathText}>
                    <strong>{item.label}</strong>
                    <small>{item.detail}</small>
                  </span>
                  <span className={styles.pathMark} aria-hidden="true">{source === key ? '✓' : '→'}</span>
                </button>
              ))}
              {path && (
                <div className={styles.pathHelp} aria-live="polite">
                  <p>{path.instruction}</p>
                  <ul>{path.checklist.map(item => <li key={item}>{item}</li>)}</ul>
                </div>
              )}
            </div>
          )}

          {step.tip && <p className={styles.tip}>{step.tip}</p>}

          {step.nodi && onAskNodi && (
            <button type="button" className={styles.nodiAsk} onClick={() => onAskNodi(step)}>
              <NodiAvatar size={20} />
              <span>
                <strong>Perguntar ao Nodi</strong>
                <small>{step.nodi.title}</small>
              </span>
              <span aria-hidden="true">↗</span>
            </button>
          )}

          <div className={styles.progress} aria-hidden="true">
            {steps.map((s, i) => (
              <span key={s.id} data-state={i < index ? 'done' : i === index ? 'current' : undefined} />
            ))}
          </div>

          <div className={styles.actions}>
            <div className={styles.actionsStart}>
              {isFirst ? (
                <button type="button" className={styles.linkBtn} onClick={() => onDismiss(step)}>Agora não</button>
              ) : (
                <button type="button" className={styles.linkBtn} onClick={goBack}>Voltar</button>
              )}
              {isLast && <button type="button" className={styles.linkBtn} onClick={onExplore}>Explorar sozinho</button>}
            </div>
            <div className={styles.actionsEnd}>
              {step.id === 'nodi' && onOpenNodi && (
                <button type="button" className={styles.ghost} onClick={onOpenNodi}>Abrir o Nodi</button>
              )}
              {isLast ? (
                <button
                  ref={primaryRef}
                  type="button"
                  className={styles.pill}
                  disabled={!source}
                  onClick={() => { if (source) onStart(source) }}
                >
                  {path?.action ?? 'Escolha um caminho'} <span aria-hidden="true">→</span>
                </button>
              ) : (
                <button ref={primaryRef} type="button" className={styles.pill} onClick={goNext}>
                  {isFirst ? 'Começar' : 'Próximo'} <span aria-hidden="true">→</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </section>
    </dialog>
  )
}

/** Par demonstrativo (public/demo-*.jpg): o modelo abre sobre o render e recua uma vez. */
function DemoCompare() {
  const [position, setPosition] = useState(100)
  const [touched, setTouched] = useState(false)

  useEffect(() => {
    const frame = requestAnimationFrame(() => setPosition(42))
    return () => cancelAnimationFrame(frame)
  }, [])

  return (
    <figure className={styles.demo}>
      <div className={styles.demoMedia} data-sweep={touched ? undefined : true}>
        {/* Par demonstrativo da SpaceNode, nunca apresentado como resultado da pessoa. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/demo-render.jpg" alt="Exemplo de render de uma casa em concreto e vidro" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/demo-sketch.jpg"
          alt="Vista do modelo usada como referência no exemplo"
          style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
        />
        <span className={styles.demoHandle} style={{ left: `${position}%` }} aria-hidden="true" />
        <span className={styles.demoTag} data-side="left" aria-hidden="true">Modelo</span>
        <span className={styles.demoTag} data-side="right" aria-hidden="true">Render</span>
      </div>
      <input
        className={styles.demoRange}
        type="range"
        min="0"
        max="100"
        value={position}
        aria-label="Comparar o modelo e o render do exemplo"
        aria-valuetext={`${position}% do modelo visível`}
        onChange={e => { setTouched(true); setPosition(Number(e.target.value)) }}
      />
      <figcaption>Exemplo. O seu resultado depende da imagem e das escolhas de geração.</figcaption>
    </figure>
  )
}
