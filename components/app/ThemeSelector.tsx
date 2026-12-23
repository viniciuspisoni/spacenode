'use client'

import { useRef } from 'react'
import { useTheme, type ThemePreference } from '@/lib/theme/ThemeProvider'

// Ícones em 14 × 14 com as retas em .5: um pixel inteiro por traço em tela 1×.
const OPTIONS: { value: ThemePreference; label: string; Icon: () => React.ReactElement }[] = [
  {
    value: 'system',
    label: 'Sistema',
    Icon: () => (
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
        <rect x="1.5" y="2.5" width="12" height="7" rx="1.25" stroke="currentColor" strokeWidth="1.1"/>
        <path d="M5 12.5h5M7.5 9.5v3" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>
      </svg>
    ),
  },
  {
    value: 'light',
    label: 'Claro',
    Icon: () => (
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
        <circle cx="7.5" cy="7.5" r="2.5" stroke="currentColor" strokeWidth="1.1"/>
        <path d="M7.5 1.5v1M7.5 12.5v1M1.5 7.5h1M12.5 7.5h1M3.25 3.25l.7.7M11.05 11.05l.7.7M11.75 3.25l-.7.7M3.95 11.05l-.7.7" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>
      </svg>
    ),
  },
  {
    value: 'dark',
    label: 'Escuro',
    Icon: () => (
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
        <path d="M12.3 8.4A5.2 5.2 0 0 1 5.6 1.7a5.4 5.4 0 1 0 6.7 6.7Z" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round"/>
      </svg>
    ),
  },
]

interface ThemeSelectorProps {
  /** 'compact' = só ícones (sidebar); 'full' = ícone + rótulo (Conta) */
  variant?: 'compact' | 'full'
}

export default function ThemeSelector({ variant = 'full' }: ThemeSelectorProps) {
  const { theme, setTheme } = useTheme()
  const compact = variant === 'compact'
  const groupRef = useRef<HTMLDivElement>(null)

  // Radiogroup: setas movem foco e seleção; Home/End vão aos extremos.
  function onKeyDown(e: React.KeyboardEvent) {
    const idx = OPTIONS.findIndex((o) => o.value === theme)
    let next = -1
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % OPTIONS.length
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + OPTIONS.length) % OPTIONS.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = OPTIONS.length - 1
    if (next === -1) return
    e.preventDefault()
    setTheme(OPTIONS[next].value)
    const buttons = groupRef.current?.querySelectorAll<HTMLButtonElement>('button[role="radio"]')
    buttons?.[next]?.focus()
  }

  return (
    <div
      ref={groupRef}
      role="radiogroup"
      aria-label="Aparência"
      className="spn-theme-seg"
      onKeyDown={onKeyDown}
    >
      {OPTIONS.map(({ value, label, Icon }) => {
        const active = theme === value
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={label}
            title={label}
            tabIndex={active ? 0 : -1}
            onClick={() => setTheme(value)}
            className={`spn-theme-seg-btn ${compact ? 'spn-theme-seg-btn--compact' : 'spn-theme-seg-btn--full'}`}
          >
            <Icon />
            {!compact && label}
          </button>
        )
      })}
    </div>
  )
}
