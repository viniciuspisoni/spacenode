'use client'

// Palco do Animar 3.0: o que está em foco agora.
//
//   vazio      → convite ao upload (arrastar, escolher, do histórico)
//   pronto     → a imagem JÁ recortada no formato escolhido — a moldura que
//                o vídeo vai ter, antes de gastar nodes
//   gerando    → a mesma moldura esmaecida, tempo decorrido e aviso de que
//                pode fechar a aba
//   resultado  → player, baixar, novo take
//   erro       → mensagem e voltar

import { useEffect, useRef, useState } from 'react'
import EmptyAnimateState from './EmptyAnimateState'
import PushOptIn from '@/components/pwa/PushOptIn'
import { useImageUpload } from '../_hooks/useImageUpload'
import { TAKES, isTakeId } from '@/lib/video/direction/takes'
import { waitLabel } from '@/lib/video/direction/engines'
import type { AnimarState } from '../_hooks/useAnimar'

interface Props {
  state: AnimarState
  onImage: (file: File, preview: string) => void
  onImageError: (message: string) => void
  onPickFromHistory: () => void
  onClear: () => void
  onBack: () => void
  onNewTake: () => void
}

function frameRatio(state: AnimarState): number {
  if (state.format === '16:9') return 16 / 9
  if (state.format === '9:16') return 9 / 16
  const s = state.imageSize
  return s ? Math.min(2.5, Math.max(0.4, s.w / s.h)) : 16 / 9
}

function downloadHref(url: string): string {
  if (url.startsWith('/api/media?')) return `${url}&download=1`
  return `/api/download?url=${encodeURIComponent(url)}&filename=spacenode-animacao.mp4`
}

export default function AnimarStage({ state, onImage, onImageError, onPickFromHistory, onClear, onBack, onNewTake }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const { loadFile } = useImageUpload({
    onLoaded: r => onImage(r.file, r.preview),
    onError: onImageError,
  })

  if (state.phase === 'success' && state.result) {
    return <Result state={state} onNewTake={onNewTake} onClear={onClear} />
  }

  if (state.phase === 'error') {
    return (
      <Centered>
        <div style={{ maxWidth: 420, textAlign: 'center' }}>
          <div style={{ fontSize: 14, color: 'var(--color-text-primary)', marginBottom: 10 }}>
            Não conseguimos gerar o vídeo
          </div>
          <div className="spn-error">{state.error ?? 'Erro desconhecido.'}</div>
          <p className="spn-hint">Se houve cobrança, os nodes voltam automaticamente para o seu saldo.</p>
          <button type="button" className="spn-ghost" onClick={onBack} style={{ marginTop: 16 }}>
            Voltar
          </button>
        </div>
      </Centered>
    )
  }

  if (!state.imagePreview && state.phase !== 'generating') {
    return (
      <div
        onDragOver={e => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={e => {
          e.preventDefault(); setDragging(false)
          const f = e.dataTransfer.files[0]
          if (f) loadFile(f)
        }}
        style={{ flex: 1, display: 'flex', flexDirection: 'column' }}
      >
        {state.error ? <div className="spn-error" style={{ margin: '14px 14px 0' }}>{state.error}</div> : null}
        <EmptyAnimateState
          isDragging={dragging}
          onPick={() => inputRef.current?.click()}
          onPickFromHistory={onPickFromHistory}
        />
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={e => { const f = e.target.files?.[0]; if (f) loadFile(f); e.target.value = '' }}
        />
      </div>
    )
  }

  const generating = state.phase === 'generating'
  const ratio = frameRatio(state)

  return (
    <Centered>
      <div style={{ width: '100%', maxWidth: ratio < 1 ? 360 : 780, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <div style={{
          position: 'relative', width: '100%', aspectRatio: String(ratio), maxHeight: '62vh',
          borderRadius: 'var(--r-card)', overflow: 'hidden', background: 'var(--color-preview-bg)',
        }}>
          {state.imagePreview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={state.imagePreview}
              alt="Primeiro quadro do vídeo"
              style={{
                width: '100%', height: '100%', objectFit: 'cover', display: 'block',
                filter: generating ? 'brightness(0.45) saturate(0.8)' : undefined,
                transition: 'filter 400ms var(--ease)',
              }}
            />
          ) : null}

          {generating ? <Progress state={state} /> : (
            <div style={{ position: 'absolute', top: 12, right: 12, display: 'flex', gap: 6 }}>
              <button type="button" className="spn-ghost" onClick={onPickFromHistory} style={chip}>Do histórico</button>
              <button type="button" className="spn-ghost" onClick={onClear} style={chip}>Trocar imagem</button>
            </div>
          )}
        </div>

        <p className="spn-hint" style={{ textAlign: 'center', marginTop: 12 }}>
          {generating
            ? 'Pode fechar esta aba: o vídeo continua sendo gerado e aparece no seu histórico.'
            : `Esta é a moldura do vídeo (${state.format === 'original' ? 'proporção original' : state.format}). Geometria, materiais e luz são preservados.`}
        </p>

        {/* Só depois de a pessoa mandar gerar: oferta de aviso (Web Push)
            para quando o vídeo terminar. Some se o aparelho não suporta ou
            o servidor está com os avisos desligados. */}
        <PushOptIn active={generating} what="video" />
      </div>
    </Centered>
  )
}

function Progress({ state }: { state: AnimarState }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const elapsed = Math.max(0, Math.floor((now - (state.startedAt ?? now)) / 1000))
  const mm = Math.floor(elapsed / 60)
  const ss = String(elapsed % 60).padStart(2, '0')
  const step =
    elapsed < 30 ? 'Preparando o primeiro quadro…' :
    elapsed < 120 ? 'Movendo a câmera pela cena…' :
    elapsed < 270 ? 'Gerando os quadros do vídeo…' :
                    'Finalizando e guardando o vídeo…'
  return (
    <div style={{
      position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center', gap: 10, color: '#fff', textAlign: 'center', padding: 16,
    }}>
      <span aria-hidden style={{
        width: 22, height: 22, borderRadius: '50%', border: '2px solid rgba(255,255,255,0.25)',
        borderTopColor: '#fff', animation: 'spin 0.9s linear infinite',
      }} />
      <div style={{ fontSize: 14, fontWeight: 500 }}>{step}</div>
      <div style={{ fontSize: 12, opacity: 0.75, fontVariantNumeric: 'tabular-nums' }}>
        {mm}:{ss} · costuma levar {waitLabel(state.duration)}
      </div>
    </div>
  )
}

function Result({ state, onNewTake, onClear }: { state: AnimarState; onNewTake: () => void; onClear: () => void }) {
  const r = state.result!
  const [failed, setFailed] = useState(false)
  const take = isTakeId(r.take) ? TAKES[r.take].label : 'Animação'
  const vertical = r.format === '9:16'
  return (
    <Centered>
      <div style={{ width: '100%', maxWidth: vertical ? 380 : 820, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ borderRadius: 'var(--r-card)', overflow: 'hidden', background: '#000' }}>
          <video
            key={r.outputUrl}
            src={r.outputUrl}
            controls autoPlay loop muted playsInline
            onError={() => setFailed(true)}
            style={{ width: '100%', display: 'block', maxHeight: '64vh' }}
          />
        </div>
        {failed ? (
          <p className="spn-hint" style={{ textAlign: 'center' }}>
            O navegador não conseguiu tocar o vídeo aqui. Baixe o arquivo para assistir.
          </p>
        ) : null}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
            {take} · {r.format === 'original' ? 'Original' : r.format} · {r.duration} s · {r.nodesCharged} nodes
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="spn-ghost" onClick={onClear} style={{ height: 36 }}>Outra imagem</button>
            <button type="button" className="spn-ghost" onClick={onNewTake} style={{ height: 36 }}>Novo take</button>
            <a className="spn-cta" href={downloadHref(r.outputUrl)} style={{ width: 'auto', minHeight: 36, padding: '0 18px', display: 'inline-flex', alignItems: 'center' }}>
              Baixar MP4
            </a>
          </div>
        </div>
      </div>
    </Centered>
  )
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px 28px 32px', overflow: 'auto' }}>
      {children}
    </div>
  )
}

const chip: React.CSSProperties = { height: 28, padding: '0 11px', fontSize: 11.5 }
