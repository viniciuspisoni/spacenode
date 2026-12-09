'use client'

// Guia da primeira imagem no Renderizar 3.0. Só mostra: a fase vem da tela
// (render3GuidePhase) e os atalhos abrem os controles que já existem. Mesmo
// desenho do guia do Renderizar clássico (.spn-guide sobre vidro).

import {
  RENDER3_GUIDE_ACTIVE, RENDER3_GUIDE_STEPS, render3GuideCopy, type Render3GuidePhase,
} from '@/lib/onboarding/render3-guide'
import type { RenderOnboardingSource } from '@/lib/onboarding'
import styles from './Onboarding.module.css'

export type Render3GuidePanel = 'luz' | 'materiais'
export type Render3GuideNext = 'editar' | 'ampliar'

function CheckGlyph() {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  )
}

export default function Render3Guide({
  phase, source, nodes, engineName, hasMaterials, comparing, editHref, upscaleHref,
  onUpload, onOpenPanel, onCompare, onNext, onDismiss, onAskNodi,
}: {
  phase: Render3GuidePhase
  source: RenderOnboardingSource | null
  /** Custo do clique com o motor escolhido. */
  nodes: number
  engineName: string
  /** A leitura achou superfícies: o atalho de Materiais tem o que mostrar. */
  hasMaterials: boolean
  /** Comparação print × render (cortina) aberta no palco. */
  comparing: boolean
  editHref: string | null
  upscaleHref: string | null
  onUpload: () => void
  onOpenPanel: (panel: Render3GuidePanel) => void
  onCompare: () => void
  onNext: (action: Render3GuideNext) => void
  onDismiss: (reason: 'close' | 'done') => void
  /** Só com o Nodi ligado. */
  onAskNodi?: () => void
}) {
  const active = RENDER3_GUIDE_ACTIVE[phase]
  const copy = render3GuideCopy(phase, source)
  const working = phase === 'reading' || phase === 'generating'

  return (
    <section className="spn-guide spn-glass" role="region" aria-label="Guia da primeira imagem">
      <div className="spn-guide-head">
        <ol className="spn-guide-steps">
          {RENDER3_GUIDE_STEPS.map((label, i) => {
            const n = i + 1
            const done = n < active
            const current = n === active
            return (
              <li key={label}
                className={done ? 'spn-guide-step spn-guide-step--done' : current ? 'spn-guide-step spn-guide-step--active' : 'spn-guide-step'}
                aria-current={current ? 'step' : undefined}>
                {i > 0 && <span className="spn-guide-sep" aria-hidden="true" />}
                <span className="spn-guide-step-num" aria-hidden="true">{done ? <CheckGlyph /> : String(n).padStart(2, '0')}</span>
                <span className="spn-guide-step-label">{label}</span>
              </li>
            )
          })}
        </ol>
        <button type="button" className="spn-guide-close" aria-label="Fechar guia" onClick={() => onDismiss('close')}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      <div className="spn-guide-body">
        <div className="spn-guide-tip">
          <p style={S.copy} aria-live="polite">
            {working && <span className="spn-guide-live" aria-hidden="true" />}
            <strong>{copy.title}</strong> {copy.text}
          </p>

          {phase === 'configure' && (
            <p style={{ ...S.copy, marginTop: 6 }}>Pronto? Clique em <strong>Renderizar</strong>: {nodes} nodes com o motor {engineName}.</p>
          )}

          {phase === 'upload' && (
            <div className={styles.tipActions}>
              <button type="button" className="spn-pill" onClick={onUpload}>Escolher imagem →</button>
              {onAskNodi && <button type="button" className="spn-pill" onClick={onAskNodi}>Perguntar ao Nodi</button>}
            </div>
          )}

          {phase === 'configure' && (
            <div className={styles.tipActions} role="group" aria-label="Ajustes opcionais">
              <button type="button" className="spn-pill" onClick={() => onOpenPanel('luz')}>Luz →</button>
              {hasMaterials && <button type="button" className="spn-pill" onClick={() => onOpenPanel('materiais')}>Materiais →</button>}
            </div>
          )}

          {phase === 'done' && (
            <div className={styles.tipActions}>
              <button type="button" className="spn-pill" aria-pressed={comparing} onClick={onCompare}>
                {comparing ? 'Ver o render' : 'Comparar com o original'}
              </button>
              {editHref && <a className="spn-pill" style={S.link} href={editHref} onClick={() => onNext('editar')}>Editar esta imagem →</a>}
              {upscaleHref && <a className="spn-pill" style={S.link} href={upscaleHref} onClick={() => onNext('ampliar')}>Ampliar →</a>}
              <button type="button" className={styles.mutedButton} onClick={() => onDismiss('done')}>Concluir o guia</button>
            </div>
          )}

          {copy.checklist && (
            <details className={styles.guideDetails}>
              <summary>O que conferir antes de enviar</summary>
              <ul style={S.list}>{copy.checklist.map(item => <li key={item}>{item}</li>)}</ul>
            </details>
          )}
        </div>
      </div>
    </section>
  )
}

const S: Record<string, React.CSSProperties> = {
  copy: { margin: 0 },
  link: { textDecoration: 'none', fontSize: 11 },
  list: { margin: '8px 0 0', paddingLeft: 18, display: 'grid', gap: 4, color: 'var(--color-text-secondary)' },
}
