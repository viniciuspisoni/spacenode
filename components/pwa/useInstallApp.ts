'use client'

import { useCallback, useEffect, useState } from 'react'
import { INSTALLABLE_EVENT, INSTALLED_EVENT } from './InstallCapture'

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

declare global {
  interface Window {
    __spnInstall?: BeforeInstallPromptEvent | null
  }
}

/** Já está rodando como app instalado? Então não há o que oferecer. */
function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    // iOS/iPadOS antigo, e o Safari do macOS quando aberto pelo Dock.
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

/**
 * Safari do macOS instala por "Arquivo ▸ Adicionar ao Dock" (Sonoma em
 * diante) e nunca dispara `beforeinstallprompt` — é o único caso em que vale
 * mostrar a opção sem ter um diálogo para abrir.
 */
function isMacSafari(): boolean {
  const ua = navigator.userAgent
  const isSafari = /Safari/.test(ua) && !/Chrome|Chromium|Edg|OPR|CriOS|FxiOS/.test(ua)
  return isSafari && /Macintosh|Mac OS X/.test(ua)
}

export type InstallMode =
  /** Nada a oferecer: já instalado, ou navegador sem suporte. */
  | 'hidden'
  /** Chrome/Edge: o evento está guardado e abre o diálogo nativo. */
  | 'prompt'
  /** Safari do macOS: só dá para instruir. */
  | 'manual'

/**
 * Fonte única do fluxo de instalação. Todo ponto de entrada (sidebar do /app,
 * rodapé da landing, tela de login) consome este hook — a decisão de QUANDO
 * aparecer e o QUE acontece no clique moram aqui, e cada consumidor só cuida
 * da própria aparência.
 *
 * O evento em si é capturado antes da hidratação por InstallCapture, no
 * <head>: `beforeinstallprompt` dispara cedo e não se repete.
 */
export function useInstallApp() {
  const [mode, setMode] = useState<InstallMode>('hidden')
  const [helpOpen, setHelpOpen] = useState(false)

  useEffect(() => {
    const sync = () => {
      if (isStandalone()) return setMode('hidden')
      if (window.__spnInstall) return setMode('prompt')
      if (isMacSafari()) return setMode('manual')
      setMode('hidden')
    }

    sync()

    const onInstalled = () => {
      setMode('hidden')
      setHelpOpen(false)
    }

    window.addEventListener(INSTALLABLE_EVENT, sync)
    window.addEventListener(INSTALLED_EVENT, onInstalled)
    return () => {
      window.removeEventListener(INSTALLABLE_EVENT, sync)
      window.removeEventListener(INSTALLED_EVENT, onInstalled)
    }
  }, [])

  const install = useCallback(async () => {
    // Sem diálogo nativo a abrir: a ajuda do Safari só vale no Safari. Em
    // qualquer outro navegador, sumir é a resposta honesta.
    if (mode === 'manual') {
      setHelpOpen(true)
      return
    }

    const evt = window.__spnInstall
    if (!evt) {
      setMode('hidden')
      return
    }

    // O evento é de uso único: depois de promptar, some das duas pontas.
    window.__spnInstall = null
    await evt.prompt()
    const { outcome } = await evt.userChoice
    // Recusou: some nesta sessão (o `appinstalled` cuida do aceite).
    if (outcome === 'dismissed') setMode('hidden')
  }, [mode])

  return { mode, install, helpOpen, closeHelp: () => setHelpOpen(false) }
}
