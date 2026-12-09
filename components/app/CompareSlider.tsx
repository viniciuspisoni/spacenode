'use client'

// Comparador em cortina entre duas imagens da mesma cena (Editar 3.0: duas
// versões; Renderizar 3.0: o print e o render). A esquerda do divisor mostra
// A, a direita mostra B. Arrasta com o mouse ou o dedo; com o foco no divisor,
// as setas andam 2% (Shift: 10%). Nas pontas, uma das imagens fica inteira.
//
// O quadro tem a proporção `aspect` e as duas imagens entram inteiras nele
// (contain): nunca esticar uma delas para esconder diferença de formato.
//   • fit 'viewport' (padrão, Editar): até 62vh de altura, sem passar da largura
//   • fit 'parent' (Renderizar): ocupa a área do pai, que precisa ter altura

import { useRef, useState } from 'react'

export interface CompareSide { url: string; label: string }

export default function CompareSlider({ a, b, aspect, fit = 'viewport' }: {
  a: CompareSide
  b: CompareSide
  aspect: number
  fit?: 'viewport' | 'parent'
}) {
  const [pos, setPos] = useState(50)
  const trackRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef(false)

  const move = (clientX: number) => {
    const el = trackRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPos(Math.min(100, Math.max(0, ((clientX - r.left) / r.width) * 100)))
  }

  const track = (
    <div
      ref={trackRef}
      onPointerDown={e => { dragRef.current = true; e.currentTarget.setPointerCapture(e.pointerId); move(e.clientX) }}
      onPointerMove={e => { if (dragRef.current) move(e.clientX) }}
      onPointerUp={() => { dragRef.current = false }}
      onPointerCancel={() => { dragRef.current = false }}
      style={{
        position: 'relative',
        // 'parent': o maior quadro na proporção que cabe na área do pai
        // (unidades de container, medidas no invólucro abaixo).
        width: fit === 'parent'
          ? `min(100cqw, calc(100cqh * ${aspect}))`
          : `min(100%, calc(62vh * ${aspect}))`,
        aspectRatio: String(aspect),
        margin: '0 auto',
        borderRadius: 12,
        overflow: 'hidden',
        cursor: 'ew-resize',
        userSelect: 'none',
        touchAction: 'none',
        background: '#0a0a0a',
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={b.url} alt={b.label} draggable={false} style={IMG} />
      <div style={{ position: 'absolute', inset: 0, clipPath: `inset(0 ${100 - pos}% 0 0)` }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={a.url} alt={a.label} draggable={false} style={IMG} />
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Divisor da comparação"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pos)}
        aria-valuetext={`${Math.round(pos)}% de ${a.label}`}
        onKeyDown={e => {
          const step = e.shiftKey ? 10 : 2
          if (e.key === 'ArrowLeft') { e.preventDefault(); setPos(p => Math.max(0, p - step)) }
          if (e.key === 'ArrowRight') { e.preventDefault(); setPos(p => Math.min(100, p + step)) }
        }}
        style={{ position: 'absolute', top: 0, bottom: 0, left: `${pos}%`, width: 32, transform: 'translateX(-16px)', display: 'flex', justifyContent: 'center', outlineOffset: -4 }}
      >
        <span style={{ width: 2, height: '100%', background: 'rgba(255,255,255,0.92)', boxShadow: '0 0 6px rgba(0,0,0,0.4)' }} />
        <span aria-hidden="true" style={KNOB}>‹ ›</span>
      </div>
      <span style={corner('left')}>{a.label}</span>
      <span style={corner('right')}>{b.label}</span>
    </div>
  )

  if (fit === 'viewport') return track
  return (
    // O invólucro estica na área do pai (alignSelf) e vira o container das
    // medidas: a altura dele vem do pai, nunca das imagens.
    <div style={{ flex: 1, alignSelf: 'stretch', minWidth: 0, minHeight: 280, containerType: 'size', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {track}
    </div>
  )
}

const IMG: React.CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none' }

const KNOB: React.CSSProperties = {
  position: 'absolute', top: '50%', transform: 'translateY(-50%)',
  width: 32, height: 32, borderRadius: 999, display: 'flex', alignItems: 'center', justifyContent: 'center',
  background: '#fff', color: '#111', fontSize: 13, fontWeight: 600, boxShadow: '0 2px 10px rgba(0,0,0,0.35)',
}

function corner(side: 'left' | 'right'): React.CSSProperties {
  return {
    position: 'absolute', top: 12, [side]: 12, maxWidth: '45%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
    fontSize: 12, color: '#fff', background: 'rgba(0,0,0,0.55)', padding: '4px 10px', borderRadius: 8, pointerEvents: 'none',
  }
}
