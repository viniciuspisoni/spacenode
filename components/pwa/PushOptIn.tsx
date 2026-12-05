'use client'

import { usePushOptIn } from './usePushOptIn'

// "Avisar quando ficar pronto?" — oferta discreta de Web Push que aparece
// DEPOIS que a pessoa começa um trabalho demorado (vídeo do Animar, Ampliar
// em 4K/8K). Nada aparece ao abrir a página; ver usePushOptIn.
//
// Some sozinho quando o aparelho não suporta, o servidor está desligado
// (WEB_PUSH_ENABLED), a pessoa já bloqueou os avisos antes ou dispensou a
// oferta há menos de 30 dias.

interface Props {
  /** Liga a oferta. A tela passa true só depois da ação da pessoa. */
  active: boolean
  /** O que vai ficar pronto (muda a concordância do texto). */
  what: 'video' | 'imagem'
  align?: 'center' | 'start'
}

const TEXT = {
  video: { ask: 'Avisar quando ficar pronto?', on: 'Avisamos neste aparelho quando o vídeo ficar pronto.' },
  imagem: { ask: 'Avisar quando ficar pronta?', on: 'Avisamos neste aparelho quando a imagem ficar pronta.' },
} as const

export default function PushOptIn({ active, what, align = 'center' }: Props) {
  const { state, enable, dismiss } = usePushOptIn(active)
  const text = TEXT[what]
  if (!active || state === 'hidden') return null

  const wrap: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    alignItems: align === 'center' ? 'center' : 'flex-start',
    textAlign: align === 'center' ? 'center' : 'left',
    gap: 8,
    marginTop: 12,
  }

  if (state === 'on') {
    return (
      <p className="spn-hint" style={{ ...wrap, marginTop: 8 }} role="status">
        {text.on}
      </p>
    )
  }
  if (state === 'blocked') {
    return (
      <p className="spn-hint" style={{ ...wrap, marginTop: 8 }} role="status">
        Os avisos ficaram bloqueados neste navegador. Dá para liberar nas configurações do site.
      </p>
    )
  }
  if (state === 'error') {
    return (
      <p className="spn-hint" style={{ ...wrap, marginTop: 8 }} role="status">
        Não deu para ativar os avisos agora. O resultado aparece no Histórico do mesmo jeito.
      </p>
    )
  }

  const working = state === 'working'
  return (
    <div style={wrap} role="group" aria-label="Avisos">
      <span style={{ fontSize: 12.5, fontWeight: 560, color: 'var(--color-text-primary)' }}>
        {text.ask}
      </span>
      <span className="spn-hint" style={{ marginTop: -4 }}>
        Mandamos um aviso para este aparelho, mesmo se você sair desta tela.
      </span>
      <span style={{ display: 'flex', gap: 6 }}>
        <button type="button" className="spn-pill" style={primary} onClick={enable} disabled={working}>
          {working ? 'Ativando…' : 'Avisar'}
        </button>
        <button type="button" className="spn-pill" onClick={dismiss} disabled={working}>
          Agora não
        </button>
      </span>
    </div>
  )
}

const primary: React.CSSProperties = {
  background: 'var(--color-chip-active)',
  color: 'var(--color-chip-active-foreground)',
  fontWeight: 560,
  borderColor: 'transparent',
}
