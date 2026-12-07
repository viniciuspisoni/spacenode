'use client'

// ── Casco do "Como usar" ──────────────────────────────────────────────────────
//
// Montado uma vez no layout do /app. Abre o passo a passo (GuidedTour):
//   · sozinho, na primeira visita ao Dashboard (profiles.onboarding_completed_at nulo);
//   · pelo item "Como usar" da sidebar, pelo "Começar com o guia" do dashboard e
//     pela ação "Abrir o Como usar" do Nodi (evento TOUR_START_EVENT), em
//     qualquer tela do app: os alvos (sidebar, saldo, botão do Nodi) estão no layout;
//   · ao chegar em qualquer /app/...#tour (links antigos e externos).
//
// "Perguntar ao Nodi" pausa o tour (o modal sai e o painel do Nodi abre com a
// resposta da base); quando a pessoa fecha o painel, o tour volta no mesmo
// passo. Se o Nodi navegar para outra tela, o tour termina ali.
//
// Destinos (onboardingHref): modelo e foto abrem o Renderizar 3.0 com o guia
// da primeira imagem; com RENDER3_ENABLED desligado, o clássico com #guia.
// Um render existente vai ao Editar. Os eventos de cta_clicked seguem os
// mesmos (com flow_version) e onboarding_completed_at é gravado ao dispensar
// ou começar.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { track } from '@/lib/analytics/client'
import { onboardingHref, type OnboardingSource } from '@/lib/onboarding'
import { isModuleEnabled } from '@/lib/nav/modules-config'
import { TOUR_FLOW_VERSION, TOUR_START_EVENT, buildTourSteps, type TourStep } from '@/lib/onboarding/tour'
import { NODI_CLOSED_EVENT, openNodi, type NodiClosedDetail } from '@/lib/nodi/events'
import GuidedTour from './GuidedTour'

export { TOUR_START_EVENT }

const SURFACE = 'como_usar'
type Outcome = 'dismissed' | 'started_render' | 'started_edit'

export default function WelcomeTour({ needsOnboarding, nodiEnabled = false, render3Enabled = false }: {
  needsOnboarding: boolean
  /** NODI_ENABLED, lido no servidor pelo layout. */
  nodiEnabled?: boolean
  /** RENDER3_ENABLED, lido no servidor pelo layout: decide o Renderizar de destino. */
  render3Enabled?: boolean
}) {
  const pathname = usePathname()
  const router = useRouter()
  const steps = useMemo(() => buildTourSteps({ nodi: nodiEnabled, isEnabled: isModuleEnabled }), [nodiEnabled])
  const [open, setOpen] = useState(false)
  const [paused, setPaused] = useState(false)
  const [index, setIndex] = useState(0)
  const [session, setSession] = useState(0)
  const autoStarted = useRef(false)
  const pendingPersist = useRef(needsOnboarding)
  const persisting = useRef(false)
  // Espelhos para os ouvintes de janela, sem refazer a inscrição a cada passo.
  const live = useRef({ open: false, paused: false, step: steps[0] as TourStep | undefined })
  useEffect(() => {
    live.current = { open, paused, step: steps[index] }
  }, [open, paused, index, steps])

  const start = useCallback(() => {
    autoStarted.current = true
    setSession(value => value + 1)
    setIndex(0)
    setPaused(false)
    setOpen(true)
    track('cta_clicked', { cta: 'onboarding_tour_started', surface: SURFACE, flow_version: TOUR_FLOW_VERSION })
  }, [])

  const markSeen = useCallback((outcome: Outcome) => {
    if (!pendingPersist.current || persisting.current) return
    persisting.current = true
    void (async () => {
      try {
        const supabase = createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return
        const { data, error } = await supabase.from('profiles')
          .update({ onboarding_completed_at: new Date().toISOString() })
          .eq('id', user.id).is('onboarding_completed_at', null).select('id')
        if (!error && data?.length) {
          pendingPersist.current = false
          track('onboarding_completed', { surface: SURFACE, outcome, flow_version: TOUR_FLOW_VERSION })
        }
      } catch {
        // Best effort: a failed write allows the introduction on a later visit.
      } finally { persisting.current = false }
    })()
  }, [])

  const close = useCallback(() => {
    setOpen(false)
    setPaused(false)
  }, [])

  const dismiss = useCallback((step: TourStep) => {
    close()
    track('cta_clicked', {
      cta: 'onboarding_tour_skipped', surface: SURFACE, step: step.id,
      step_index: steps.indexOf(step) + 1, flow_version: TOUR_FLOW_VERSION,
    })
    markSeen('dismissed')
  }, [close, steps, markSeen])

  const explore = useCallback(() => {
    close()
    track('cta_clicked', { cta: 'onboarding_tour_explore', surface: SURFACE, flow_version: TOUR_FLOW_VERSION })
    markSeen('dismissed')
  }, [close, markSeen])

  const launch = useCallback((source: OnboardingSource) => {
    close()
    const href = onboardingHref(source, render3Enabled)
    track('cta_clicked', { cta: 'onboarding_first_action', source, surface: SURFACE, flow_version: TOUR_FLOW_VERSION,
      destination: href.split('?')[0] })
    markSeen(source === 'render' ? 'started_edit' : 'started_render')
    router.push(href)
  }, [close, markSeen, router, render3Enabled])

  const goTo = useCallback((next: number) => {
    setIndex(next)
    const step = steps[next]
    if (step) {
      track('cta_clicked', {
        cta: 'onboarding_tour_step_viewed', step: step.id, step_index: next + 1,
        steps_total: steps.length, surface: SURFACE, flow_version: TOUR_FLOW_VERSION,
      })
    }
  }, [steps])

  const askNodi = useCallback((step: TourStep) => {
    if (!step.nodi) return
    setPaused(true)
    track('cta_clicked', { cta: 'onboarding_tour_nodi_asked', step: step.id, kb: step.nodi.kbId, surface: SURFACE, flow_version: TOUR_FLOW_VERSION })
    openNodi({ kbId: step.nodi.kbId, title: step.nodi.title })
  }, [])

  const openNodiPanel = useCallback(() => {
    setPaused(true)
    track('cta_clicked', { cta: 'onboarding_tour_nodi_opened', surface: SURFACE, flow_version: TOUR_FLOW_VERSION })
    openNodi()
  }, [])

  // Primeira visita (só no Dashboard) e chegada por #tour (qualquer tela do app).
  useEffect(() => {
    const manual = window.location.hash === '#tour'
    if (manual) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    else if (pathname !== '/app' || !needsOnboarding || autoStarted.current) return
    const timer = window.setTimeout(start, manual ? 100 : 500)
    return () => window.clearTimeout(timer)
  }, [pathname, needsOnboarding, start])

  // Sidebar, dashboard e Nodi abrem por evento, sem navegar.
  useEffect(() => {
    window.addEventListener(TOUR_START_EVENT, start)
    return () => window.removeEventListener(TOUR_START_EVENT, start)
  }, [start])

  // O Nodi fechado pela pessoa devolve o tour ao mesmo passo.
  useEffect(() => {
    const onNodiClosed = (e: Event) => {
      const { open: isOpen, paused: isPaused } = live.current
      if (!isOpen || !isPaused) return
      if ((e as CustomEvent<NodiClosedDetail>).detail?.byUser) setPaused(false)
    }
    window.addEventListener(NODI_CLOSED_EVENT, onNodiClosed)
    return () => window.removeEventListener(NODI_CLOSED_EVENT, onNodiClosed)
  }, [])

  // Mudou de tela com o tour aberto (ou pausado no Nodi): termina, e conta como visto.
  const lastPath = useRef(pathname)
  useEffect(() => {
    if (lastPath.current === pathname) return
    lastPath.current = pathname
    if (!live.current.open) return
    const frame = requestAnimationFrame(() => {
      close()
      markSeen('dismissed')
    })
    return () => cancelAnimationFrame(frame)
  }, [pathname, close, markSeen])

  if (!open || paused || steps.length === 0) return null
  return (
    <GuidedTour
      key={session}
      steps={steps}
      index={index}
      onIndex={goTo}
      onDismiss={dismiss}
      onStart={launch}
      onExplore={explore}
      onSourceSelected={source => track('cta_clicked', { cta: 'onboarding_source_selected', source, surface: SURFACE, flow_version: TOUR_FLOW_VERSION })}
      onAskNodi={nodiEnabled ? askNodi : undefined}
      onOpenNodi={nodiEnabled ? openNodiPanel : undefined}
    />
  )
}
