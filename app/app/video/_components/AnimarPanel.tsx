'use client'

// Painel do Animar 3.0. Três decisões, nessa ordem, e nada mais:
//
//   Movimento   o take, já pré-escolhido pela leitura da imagem
//   Formato     Apresentação 16:9 · Reels 9:16 · Original
//   Duração     5 s · 10 s
//
// Motor, resolução e texto do prompt são decisão da SpaceNode, não do
// arquiteto. O campo de ajuste é opcional e curto.

import { ChoiceGroup, Segmented } from '@/components/app/glass'
import { TAKES, takesFor } from '@/lib/video/direction/takes'
import { waitLabel, type DurationId, type FormatId } from '@/lib/video/direction/engines'
import type { Ambient } from '@/lib/video/direction/reading'
import type { AnimarDispatch, AnimarState } from '../_hooks/useAnimar'

const AMBIENT_LABELS: Record<Ambient, string> = {
  vegetation: 'vegetação',
  water: 'água',
  sky: 'nuvens',
  curtains: 'cortinas',
  fire: 'lareira',
}

const FORMAT_ITEMS: { value: FormatId; label: string }[] = [
  { value: '16:9', label: 'Apresentação' },
  { value: '9:16', label: 'Reels' },
  { value: 'original', label: 'Original' },
]

const DURATION_ITEMS: { value: DurationId; label: string }[] = [
  { value: '5', label: '5 s' },
  { value: '10', label: '10 s' },
]

interface Props {
  state: AnimarState
  dispatch: AnimarDispatch
  nodeCost: number
  onGenerate: () => void
}

export default function AnimarPanel({ state, dispatch, nodeCost, onGenerate }: Props) {
  const { phase, reading } = state
  const generating = phase === 'generating'
  const hasImage = !!state.imageFile
  const locked = generating || !hasImage
  const insufficient = state.credits < nodeCost
  const canGenerate = hasImage && !!state.sourceKey && phase === 'ready' && !insufficient

  const options = takesFor(reading)
  const suggested = reading?.source === 'ai' ? reading.recommended[0] : null

  const cta =
    generating        ? 'Gerando vídeo…' :
    !hasImage         ? 'Envie uma imagem' :
    phase === 'reading' ? 'Lendo a imagem…' :
    insufficient      ? 'Saldo insuficiente' :
                        'Gerar vídeo'

  return (
    <aside className="spn-tool-panel spn-glass spn-glass--chrome">
      <div className="spn-tool-panel-body">
        <ReadingCard state={state} />

        <div className="spn-field">
          <span className="spn-field-label">Movimento</span>
          <ChoiceGroup
            label="Movimento de câmera"
            cols={2}
            value={state.take}
            onChange={take => dispatch({ type: 'take', take })}
            options={options.map(id => ({
              value: id,
              title: TAKES[id].label,
              note: id === suggested ? `Sugerido · ${TAKES[id].note}` : TAKES[id].note,
              disabled: locked,
            }))}
          />
          {reading?.reason && state.take === suggested ? (
            <p className="spn-hint">{reading.reason}</p>
          ) : null}
        </div>

        <div className="spn-field">
          <span className="spn-field-label">Formato</span>
          <Segmented
            label="Formato do vídeo"
            value={state.format}
            onChange={format => dispatch({ type: 'format', format })}
            items={FORMAT_ITEMS.map(i => ({ ...i, disabled: locked }))}
          />
          <p className="spn-hint">
            {state.format === '16:9' ? 'Horizontal 1080p, para propostas e apresentações.'
              : state.format === '9:16' ? 'Vertical 1080p, para Reels e Stories.'
              : 'Mantém a proporção da sua imagem.'}
          </p>
        </div>

        <div className="spn-field">
          <span className="spn-field-label">Duração</span>
          <Segmented
            label="Duração do vídeo"
            value={state.duration}
            onChange={duration => dispatch({ type: 'duration', duration })}
            items={DURATION_ITEMS.map(i => ({ ...i, disabled: generating }))}
          />
        </div>

        <div className="spn-field">
          <span className="spn-field-label">Ajuste <span style={{ opacity: 0.6, fontWeight: 400 }}>· opcional</span></span>
          <textarea
            className="spn-textarea"
            rows={2}
            maxLength={200}
            value={state.note}
            disabled={generating}
            onChange={e => dispatch({ type: 'note', note: e.target.value })}
            placeholder="Ex.: luz de fim de tarde, câmera mais lenta."
          />
        </div>
      </div>

      <div className="spn-dock spn-glass spn-glass--chrome">
        {insufficient && hasImage ? (
          <div className="spn-error" style={{ marginBottom: 10 }}>
            Faltam {nodeCost - state.credits} nodes.
            {state.duration === '10' ? ' O vídeo de 5 s custa metade.' : ''}
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8 }}>
            <span className="spn-hint" style={{ marginTop: 0 }}>Fica pronto em ~{waitLabel(state.duration)}</span>
            <span className="spn-balance">
              <i className="spn-balance-dot" aria-hidden />
              Saldo <b>{state.credits}</b> nodes
            </span>
          </div>
        )}
        <button type="button" className="spn-cta" onClick={onGenerate} disabled={!canGenerate}>
          {cta} <span className="spn-cta-meta">{nodeCost} nodes</span>
        </button>
      </div>
    </aside>
  )
}

function ReadingCard({ state }: { state: AnimarState }) {
  const { phase, reading } = state
  if (!state.imageFile && phase !== 'generating') {
    return (
      <div className="spn-field">
        <span className="spn-field-label">Leitura da imagem</span>
        <p className="spn-hint" style={{ marginTop: 0 }}>
          Envie um render ou foto. A SpaceNode lê o espaço, sugere o movimento e
          preserva o projeto no vídeo.
        </p>
      </div>
    )
  }
  if (phase === 'reading' || !reading) {
    return (
      <div className="spn-field">
        <span className="spn-field-label">Leitura da imagem</span>
        <div className="spn-glass spn-glass--raised" style={cardStyle}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--color-text-secondary)' }}>
            <span aria-hidden style={spinnerStyle} />
            Lendo o espaço, a luz e o que pode se mover…
          </span>
        </div>
      </div>
    )
  }

  const ambient = reading.ambient.map(a => AMBIENT_LABELS[a])
  return (
    <div className="spn-field">
      <span className="spn-field-label">Leitura da imagem</span>
      <div className="spn-glass spn-glass--raised" style={cardStyle}>
        <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--color-text-primary)' }}>
          {reading.label}
          <span style={{ fontWeight: 400, color: 'var(--color-text-tertiary)' }}>
            {' · '}{reading.space === 'interior' ? 'interior' : reading.space === 'detail' ? 'detalhe' : reading.space === 'aerial' ? 'aérea' : 'externa'}
          </span>
        </div>
        {reading.summary ? (
          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 4, lineHeight: 1.5 }}>
            {reading.summary}
          </div>
        ) : null}
        <div style={{ fontSize: 11.5, color: 'var(--color-text-tertiary)', marginTop: 8, lineHeight: 1.5 }}>
          {ambient.length
            ? <>Ganha vida: <b style={{ fontWeight: 500, color: 'var(--color-text-secondary)' }}>{ambient.join(', ')}</b>. A arquitetura fica parada.</>
            : 'Cena estática: só a câmera se move.'}
        </div>
        {reading.source === 'fallback' ? (
          <div style={{ fontSize: 11.5, color: 'var(--color-text-tertiary)', marginTop: 6 }}>
            Leitura automática indisponível agora. Escolha o movimento abaixo.
          </div>
        ) : null}
        {reading.isTechnical ? (
          <div style={{ fontSize: 11.5, color: 'var(--color-warning)', marginTop: 6, lineHeight: 1.5 }}>
            Parece um print técnico. O vídeo mantém esse visual; para um take
            fotorrealista, renderize antes no Renderizar.
          </div>
        ) : null}
      </div>
    </div>
  )
}

const cardStyle: React.CSSProperties = {
  borderRadius: 14,
  padding: '12px 14px',
}

const spinnerStyle: React.CSSProperties = {
  width: 12, height: 12, borderRadius: '50%',
  border: '1.5px solid var(--glass-line)', borderTopColor: 'var(--color-text-secondary)',
  animation: 'spin 0.9s linear infinite',
}
