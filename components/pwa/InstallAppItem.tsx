'use client'

import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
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
 * mostrar o item sem ter um diálogo para abrir.
 */
function isMacSafari(): boolean {
  const ua = navigator.userAgent
  const isSafari = /Safari/.test(ua) && !/Chrome|Chromium|Edg|OPR|CriOS|FxiOS/.test(ua)
  return isSafari && /Macintosh|Mac OS X/.test(ua)
}

type Mode = 'hidden' | 'prompt' | 'manual'

function IconInstall() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      shapeRendering="geometricPrecision"
    >
      <path d="M12 3.75v9.75" />
      <path d="M8.4 10.15 12 13.75l3.6-3.6" />
      <path d="M4.75 16.25v1.5a2.5 2.5 0 0 0 2.5 2.5h9.5a2.5 2.5 0 0 0 2.5-2.5v-1.5" />
    </svg>
  )
}

export default function InstallAppItem({ expanded }: { expanded: boolean }) {
  const [mode, setMode] = useState<Mode>('hidden')
  const [hovered, setHovered] = useState(false)
  const [showHelp, setShowHelp] = useState(false)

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
      setShowHelp(false)
    }

    window.addEventListener(INSTALLABLE_EVENT, sync)
    window.addEventListener(INSTALLED_EVENT, onInstalled)
    return () => {
      window.removeEventListener(INSTALLABLE_EVENT, sync)
      window.removeEventListener(INSTALLED_EVENT, onInstalled)
    }
  }, [])

  const onClick = useCallback(async () => {
    const evt = window.__spnInstall
    if (!evt) {
      setShowHelp(true)
      return
    }
    // O evento é de uso único: depois de promptar, some das duas pontas.
    window.__spnInstall = null
    await evt.prompt()
    const { outcome } = await evt.userChoice
    // Recusou: some com o item nesta sessão (o `appinstalled` cuida do aceite).
    if (outcome === 'dismissed') setMode('hidden')
  }, [])

  if (mode === 'hidden') return null

  return (
    <>
      <button
        type="button"
        onClick={onClick}
        title="Instalar SpaceNode"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{
          // Mesma métrica dos itens de nav da sidebar.
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          justifyContent: expanded ? 'flex-start' : 'center',
          gap: expanded ? 10 : 0,
          width: '100%',
          padding: expanded ? '0 10px' : 0,
          height: 38,
          borderRadius: 12,
          border: 'none',
          background: hovered ? 'var(--color-surface)' : 'transparent',
          font: 'inherit',
          textAlign: 'left',
          cursor: 'pointer',
          flexShrink: 0,
          transition: 'background 0.18s ease',
        }}
      >
        <div
          style={{
            width: 30,
            height: 30,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: hovered ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
            transition: 'color 0.2s',
          }}
        >
          <span style={{ display: 'flex', transform: 'scale(0.92)' }}>
            <IconInstall />
          </span>
        </div>
        <span
          style={{
            fontSize: 13,
            color: hovered ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
            whiteSpace: 'nowrap',
            fontWeight: 450,
            letterSpacing: '-0.012em',
            opacity: expanded ? 1 : 0,
            transition: 'opacity 0.3s ease 0.08s, color 0.2s',
            flex: expanded ? 1 : '0 0 0px',
            overflow: 'hidden',
          }}
        >
          Instalar SpaceNode
        </span>
      </button>

      {showHelp && <MacSafariHelp onClose={() => setShowHelp(false)} />}
    </>
  )
}

/**
 * Diálogo centrado, e não popover ancorado: a sidebar tem `overflow: hidden`
 * e `backdrop-filter`, que juntos recortam até filhos `position: fixed` — e
 * ela se recolhe assim que o cursor sai. Um portal no centro da tela escapa
 * dos dois problemas.
 */
function MacSafariHelp({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Instalar SpaceNode"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 200,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        background: 'rgba(0, 0, 0, 0.42)',
      }}
    >
      <div
        className="spn-glass spn-glass--chrome"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 360,
          borderRadius: 'var(--r-card)',
          padding: '22px 22px 18px',
          boxShadow: 'var(--shadow-float)',
          color: 'var(--color-text-primary)',
        }}
      >
        <h2 style={{ margin: '0 0 10px', fontSize: 16, fontWeight: 560, letterSpacing: '-0.015em' }}>
          Instalar no Dock
        </h2>
        <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.6, color: 'var(--color-text-secondary)' }}>
          No Safari, abra o menu <strong style={{ color: 'var(--color-text-primary)', fontWeight: 540 }}>Arquivo</strong>{' '}
          e escolha{' '}
          <strong style={{ color: 'var(--color-text-primary)', fontWeight: 540 }}>Adicionar ao Dock</strong>. O SpaceNode
          passa a abrir em janela própria, já conectado à sua conta.
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 20 }}>
          <button
            type="button"
            onClick={onClose}
            className="spn-glass--raised"
            style={{
              height: 34,
              padding: '0 16px',
              borderRadius: 'var(--r-inner)',
              color: 'var(--color-text-primary)',
              font: 'inherit',
              fontSize: 13,
              fontWeight: 500,
              cursor: 'pointer',
            }}
          >
            Entendi
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
