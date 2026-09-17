'use client'

import { useState } from 'react'
import { useInstallApp } from './useInstallApp'
import InstallHelpDialog from './InstallHelpDialog'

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

/** Ponto de entrada dentro do /app: uma linha no fim do grupo ESCRITÓRIO. */
export default function InstallAppItem({ expanded }: { expanded: boolean }) {
  const { mode, install, helpOpen, closeHelp } = useInstallApp()
  const [hovered, setHovered] = useState(false)

  if (mode === 'hidden') return null

  return (
    <>
      <button
        type="button"
        onClick={install}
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

      {helpOpen && <InstallHelpDialog onClose={closeHelp} />}
    </>
  )
}
