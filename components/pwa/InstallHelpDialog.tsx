'use client'

import { useEffect } from 'react'
import { createPortal } from 'react-dom'

/**
 * Instrução para o Safari do macOS, que instala pelo menu e nunca dispara
 * `beforeinstallprompt`.
 *
 * Diálogo centrado, e não popover ancorado: na sidebar do /app o gatilho vive
 * dentro de um container com `overflow: hidden` + `backdrop-filter`, que
 * juntos recortam até filhos `position: fixed` — e a sidebar se recolhe assim
 * que o cursor sai. Um portal no centro da tela escapa dos dois problemas e
 * serve igual aos gatilhos da landing e do login.
 */
export default function InstallHelpDialog({ onClose }: { onClose: () => void }) {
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
