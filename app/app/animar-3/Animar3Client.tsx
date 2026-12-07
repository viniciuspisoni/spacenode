'use client'

// Animar 3.0 — a tela do protótipo de 05/12 (identidade da LP 3.0, tokens do
// Dashboard), ligada à fila de vídeo do Animar:
//   • palco com a imagem, prévia do movimento em CSS ("não é o vídeo") e o
//     recorte do formato; a leitura da imagem logo abaixo
//   • 01 Movimento · 02 Termina em (mesma cena / outra imagem) · 03 Formato ·
//     04 Duração · 05 Motor (Polaris 3.0 ou Capella 3.0, lib/animar3/engines)
//   • vídeo pronto no palco com Baixar, Continuar daqui (o último quadro vira
//     o início de um novo take) e Novo take; galeria "Seus vídeos"

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import Link from 'next/link'
import { EditV2ImportModal } from '@/components/editar/EditV2ImportModal'
import { toMediaProxyUrl } from '@/lib/storage/media-url'
import { TAKES, takesFor, type TakeId } from '@/lib/video/direction/takes'
import type { DurationId, FormatId } from '@/lib/video/direction/engines'
import type { Animar3EngineId, Animar3EngineView } from '@/lib/animar3/engines'
import { consumeHandoff } from '@/components/nodi/actions-bus'
import { useImageUpload } from '../video/_hooks/useImageUpload'
import { readAnimar3Handoff, useAnimar3, type Animar3Handoff, type Animar3Result } from './useAnimar3'
import s from './Animar3.module.css'

const TAKE_ICON: Record<TakeId, string> = {
  aproximar: 'M13 21V7M8 12l5-5 5 5',
  deslizar: 'M5 13h16M16 8l5 5-5 5',
  afastar: 'M13 5v14M8 14l5 5 5-5',
  revelar: 'M5 17c3-8 13-8 16 0M17 13l4 4-5 1',
  detalhe: 'M8 18l8-8M11 10h5v5',
  fixa: 'M13 9v6M9 21l4-6 4 6M9 6h8v3H9z',
}

const AMBIENT_PT: Record<string, string> = {
  fire: 'lareira', vegetation: 'plantas', water: 'água', sky: 'nuvens', curtains: 'cortinas',
}
const SPACE_PT: Record<string, string> = {
  interior: 'interior', exterior: 'externa', aerial: 'aérea', detail: 'detalhe',
}
const FORMATS: Array<{ id: FormatId; label: string; hint: string }> = [
  { id: '16:9', label: '16:9', hint: 'Apresentação, horizontal.' },
  { id: '9:16', label: '9:16', hint: 'Reels e Stories, vertical.' },
  { id: 'original', label: 'Original', hint: 'Mantém a proporção da imagem.' },
]
const DURATIONS: DurationId[] = ['5', '10']
const VISIBLE_TAKES = 4

function takeName(take: string): string {
  if (take === 'transicao') return 'Outra imagem'
  return (TAKES as Record<string, { label: string } | undefined>)[take]?.label ?? 'Vídeo'
}

function listPt(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}`
}

function clock(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
}

function imageSize(src: string): Promise<{ w: number; h: number }> {
  return new Promise(resolve => {
    const img = new Image()
    img.onload = () => resolve({ w: img.naturalWidth || 16, h: img.naturalHeight || 9 })
    img.onerror = () => resolve({ w: 16, h: 9 })
    img.src = src
  })
}

function downloadHref(url: string): string {
  if (url.startsWith('/api/media?')) return `${url}&download=1`
  return `/api/download?url=${encodeURIComponent(url)}&filename=spacenode-animacao.mp4`
}

async function fileFromUrl(url: string, name: string): Promise<File> {
  const res = await fetch(toMediaProxyUrl(url) ?? url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const blob = await res.blob()
  const type = blob.type.startsWith('image/') ? blob.type : 'image/jpeg'
  return new File([blob], `${name}.${type.split('/')[1]?.replace('jpeg', 'jpg') ?? 'jpg'}`, { type })
}

/** Último quadro do vídeo, em JPEG: vira o início do próximo take. O vídeo é
 *  baixado como blob para o canvas não ficar "sujo" por origem cruzada. */
async function lastFrameFile(url: string): Promise<File> {
  const res = await fetch(toMediaProxyUrl(url) ?? url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const blobUrl = URL.createObjectURL(await res.blob())
  try {
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    video.src = blobUrl
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve()
      video.onerror = () => reject(new Error('vídeo ilegível'))
    })
    await new Promise<void>((resolve, reject) => {
      video.onseeked = () => resolve()
      video.onerror = () => reject(new Error('vídeo ilegível'))
      video.currentTime = Math.max(0, video.duration - 0.05)
    })
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    canvas.getContext('2d')?.drawImage(video, 0, 0)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.95))
    if (!blob) throw new Error('quadro vazio')
    return new File([blob], 'ultimo-quadro.jpg', { type: 'image/jpeg' })
  } finally {
    URL.revokeObjectURL(blobUrl)
  }
}

export default function Animar3Client({ initialCredits, engines, defaultEngine, sourceUrl }: {
  initialCredits: number
  engines: Animar3EngineView[]
  defaultEngine: Animar3EngineId
  /** URL de uma imagem do Histórico a pré-carregar (deep link ?source=). */
  sourceUrl?: string | null
}) {
  const a = useAnimar3({ initialCredits, engines, defaultEngine })
  const { state, dispatch, engine, nodeCost, withEnd } = a

  const fileRef = useRef<HTMLInputElement>(null)
  const endFileRef = useRef<HTMLInputElement>(null)
  const importedRef = useRef<string | null>(null)
  const stageRef = useRef<HTMLElement>(null)
  // Vídeo aberto da galeria: o "Novo take" reimporta a imagem de origem dele.
  const [fromHistory, setFromHistory] = useState(false)
  const [importTarget, setImportTarget] = useState<'start' | 'end' | null>(null)
  const [showAllTakes, setShowAllTakes] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  // Medidas do vídeo no palco, presas à URL: trocar de vídeo descarta as antigas.
  const [loadedDims, setLoadedDims] = useState<{ url: string; w: number; h: number } | null>(null)

  async function loadStart(file: File, preview: string) {
    setFromHistory(false)
    setShowAllTakes(false)
    void a.setImage(file, preview, await imageSize(preview))
  }

  const startUpload = useImageUpload({
    onLoaded: r => void loadStart(r.file, r.preview),
    onError: message => dispatch({ type: 'error', message }),
  })
  const endUpload = useImageUpload({
    onLoaded: r => void a.setEndImage(r.file, r.preview),
    onError: message => dispatch({ type: 'error', message }),
  })

  async function importFrom(url: string, target: 'start' | 'end') {
    setImportTarget(null)
    try {
      const file = await fileFromUrl(url, target === 'end' ? 'imagem-final' : 'historico')
      ;(target === 'end' ? endUpload : startUpload).loadFile(file)
    } catch (error) {
      console.error('[animar3] import do histórico falhou:', error)
      dispatch({ type: 'error', message: 'Não foi possível importar esta imagem. Baixe o arquivo e envie manualmente.' })
    }
  }

  // Deep link (?source=) vindo do Renderizar, do Histórico ou do plugin.
  useEffect(() => {
    if (!sourceUrl || importedRef.current === sourceUrl) return
    // Marca dentro do frame: no StrictMode o efeito roda duas vezes e a 1ª
    // limpeza cancela o frame; marcar antes faria a 2ª rodada desistir.
    const frame = requestAnimationFrame(() => {
      importedRef.current = sourceUrl
      void importFrom(sourceUrl, 'start')
    })
    return () => cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceUrl])

  // Pedido preparado pelo Nodi (motor, duração, movimento, formato, ajuste).
  // Motor, duração e ajuste entram já. Movimento e formato esperam a leitura
  // da imagem, porque uma imagem nova redefine os dois; o movimento só vale se
  // a leitura o oferece para esta cena.
  const handoffRef = useRef<Animar3Handoff | null>(null)
  useEffect(() => {
    const handoff = consumeHandoff('animar')
    if (!handoff) return
    const pick = readAnimar3Handoff(engines, handoff.settings, handoff.prompt)
    handoffRef.current = pick
    if (pick.engine) dispatch({ type: 'engine', engine: pick.engine })
    if (pick.duration) dispatch({ type: 'duration', duration: pick.duration })
    if (pick.note) dispatch({ type: 'note', note: pick.note })
  }, [engines, dispatch])

  useEffect(() => {
    const pick = handoffRef.current
    if (!pick || state.phase !== 'ready' || !state.reading) return
    handoffRef.current = null
    if (pick.take && takesFor(state.reading).includes(pick.take)) dispatch({ type: 'take', take: pick.take })
    if (pick.format) dispatch({ type: 'format', format: pick.format })
  }, [state.phase, state.reading, dispatch])

  // Ctrl+V cola uma imagem como início (fora de campos de texto).
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target?.closest('input, textarea, [contenteditable="true"]')) return
      const file = [...(e.clipboardData?.files ?? [])].find(f => f.type.startsWith('image/'))
      if (!file || state.phase === 'generating') return
      e.preventDefault()
      startUpload.loadFile(file)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [state.phase, startUpload])

  // Relógio do "gerando".
  useEffect(() => {
    if (state.phase !== 'generating') return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [state.phase])

  function openVideo(result: Animar3Result) {
    if (state.phase === 'generating') return
    setFromHistory(true)
    dispatch({ type: 'success', result })
    // A galeria fica abaixo do palco: sem rolar, o clique parece não fazer nada.
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    stageRef.current?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' })
  }

  function newTake() {
    if (fromHistory && state.result?.inputUrl) {
      void importFrom(state.result.inputUrl, 'start')
      return
    }
    dispatch({ type: 'back' })
  }

  async function continueFromHere() {
    if (!state.result || busy) return
    setBusy(true)
    try {
      startUpload.loadFile(await lastFrameFile(state.result.outputUrl))
    } catch (error) {
      console.error('[animar3] último quadro falhou:', error)
      dispatch({ type: 'error', message: 'Não foi possível pegar o último quadro deste vídeo.' })
    } finally {
      setBusy(false)
    }
  }

  // ── Derivados ──────────────────────────────────────────────────────────────
  const reading = state.reading
  const ranked = reading ? takesFor(reading) : []
  const visibleTakes = (() => {
    if (showAllTakes) return ranked
    const v = ranked.slice(0, VISIBLE_TAKES)
    if (ranked.includes(state.take) && !v.includes(state.take)) v[v.length - 1] = state.take
    return v
  })()
  const moreTakes = ranked.length - visibleTakes.length
  const suggested = reading?.recommended.find(t => ranked.includes(t)) ?? ranked[0]

  const ar = state.imageSize ? state.imageSize.w / state.imageSize.h : 16 / 9
  const target = state.format === '16:9' ? 16 / 9 : state.format === '9:16' ? 9 / 16 : ar
  const success = state.phase === 'success' && !!state.result
  const videoDims = loadedDims && loadedDims.url === state.result?.outputUrl ? loadedDims : null
  const resultAr = videoDims
    ? videoDims.w / videoDims.h
    : state.result?.format === '9:16' ? 9 / 16 : state.result?.format === 'original' ? ar : 16 / 9
  const frameAr = success ? resultAr : ar
  const crop = !success && Math.abs(target - ar) > 0.02
    ? (target < ar ? { width: `${(target / ar) * 100}%`, height: '100%' } : { width: '100%', height: `${(ar / target) * 100}%` })
    : null

  const chosen = engines.find(e => e.id === state.engine) ?? engines[0]
  const engineNote = chosen.id !== engine.id
    ? withEnd
      ? `${chosen.name} não termina em outra imagem: vai no ${engine.name}.`
      : state.take === 'fixa'
        ? `${chosen.name} congela a cena: a câmera fixa vai no ${engine.name}.`
        : `Este movimento vai no ${engine.name}.`
    : null

  const running = engines.find(e => e.id === state.runningEngine) ?? engine
  const elapsed = state.startedAt ? now - state.startedAt : 0
  const expected = running.expectedSeconds[state.duration] * 1000
  const progress = Math.min(95, (elapsed / expected) * 100)

  const insufficient = state.phase !== 'empty' && state.credits < nodeCost
  const canReuseFromHistory = success && fromHistory
  const cta = (() => {
    if (state.phase === 'empty') return { label: 'Envie uma imagem', disabled: true }
    if (state.phase === 'reading') return { label: 'Lendo a imagem…', disabled: true }
    if (state.phase === 'generating') return { label: 'Gerando…', disabled: true }
    if (canReuseFromHistory) return { label: 'Novo take desta imagem', disabled: false, onClick: newTake }
    if (withEnd && !state.end) return { label: 'Escolha a imagem final', disabled: true }
    if (withEnd && !state.end?.key) return { label: 'Enviando a imagem final…', disabled: true }
    return {
      label: success ? 'Gerar outro take' : 'Gerar vídeo',
      disabled: insufficient || !state.sourceKey,
      onClick: () => void a.generate(),
    }
  })()

  const locked = state.phase === 'empty' || state.phase === 'generating'
  const takesLocked = locked || state.phase === 'reading' || withEnd

  const dropHandlers = {
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); if (state.phase !== 'generating') setDragging(true) },
    onDragLeave: () => setDragging(false),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault()
      setDragging(false)
      const file = [...e.dataTransfer.files].find(f => f.type.startsWith('image/'))
      if (file && state.phase !== 'generating') startUpload.loadFile(file)
    },
  }

  return (
    <div className={s.page}>
      <div className={s.wrap}>
        <header className={s.top}>
          <div>
            <p className={s.eyebrow}>Animar</p>
            <h1 className={s.title}>Do render ao vídeo. <span>Só a câmera anda.</span></h1>
          </div>
          <div className={s.balance}>
            <b>{state.credits.toLocaleString('pt-BR')} nodes</b>
            <small>
              Saldo · <Link className={s.under} href="/app/billing">ver planos</Link>
              {' · '}<Link className={s.under} href="/app/video?classico=1">Animar clássico</Link>
            </small>
          </div>
        </header>

        <div className={s.tool}>
          {/* ── Palco ── */}
          <section ref={stageRef} className={s.stage} aria-label="Palco" {...dropHandlers}>
            <input
              ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden
              onChange={e => { const f = e.target.files?.[0]; if (f) startUpload.loadFile(f); e.target.value = '' }}
            />
            <input
              ref={endFileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden
              onChange={e => { const f = e.target.files?.[0]; if (f) endUpload.loadFile(f); e.target.value = '' }}
            />

            {state.phase === 'empty' && !success ? (
              <div className={`${s.empty} ${dragging ? s.emptyOn : ''}`}>
                <p className={s.eyebrow}>Comece por uma imagem</p>
                <h2>Solte um render. <span>Ou cole com Ctrl+V.</span></h2>
                <div className={s.row}>
                  <button type="button" className={s.pill} onClick={() => fileRef.current?.click()}>
                    {startUpload.isProcessing ? 'Preparando…' : 'Enviar imagem'}
                  </button>
                  <button type="button" className={s.under} onClick={() => setImportTarget('start')}>Escolher do Histórico</button>
                </div>
                <p className={s.hint}>JPG, PNG ou WebP. Render, foto de obra ou print do SketchUp.</p>
                <div className={s.three}>
                  <div><small>01</small><b>Lê.</b><p>Reconhece o espaço e o que pode se mover: água, plantas, nuvens, fogo.</p></div>
                  <div><small>02</small><b>Dirige.</b><p>Sugere o movimento de câmera que valoriza o projeto.</p></div>
                  <div><small>03</small><b>Preserva.</b><p>Paredes retas, materiais e mobiliário iguais ao render.</p></div>
                </div>
              </div>
            ) : (
              <>
                <div className={s.frameBox}>
                  <div
                    className={`${s.frame} ${dragging ? s.frameOn : ''}`}
                    style={{ '--ar': String(frameAr) } as CSSProperties}
                  >
                    {success && state.result ? (
                      <video
                        key={state.result.outputUrl}
                        className={s.video}
                        src={state.result.outputUrl}
                        controls autoPlay muted loop playsInline
                        onLoadedMetadata={e => {
                          const url = state.result?.outputUrl
                          if (url) setLoadedDims({ url, w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })
                        }}
                      />
                    ) : state.imagePreview ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          key={`${state.take}-${withEnd}`}
                          className={`${s.src} ${state.phase === 'ready' && !withEnd ? s[`mv_${state.take}`] ?? '' : ''}`}
                          src={state.imagePreview} alt=""
                        />
                        {withEnd && state.end && state.phase === 'ready' && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img className={`${s.src} ${s.endFade}`} src={state.end.preview} alt="" />
                        )}
                        {state.phase === 'ready' && (
                          <span className={s.tagTL}>Prévia do movimento · não é o vídeo</span>
                        )}
                        {state.phase === 'reading' && <span className={s.tagTL}>Lendo a imagem…</span>}
                        {crop && <div className={s.crop} style={crop} />}
                      </>
                    ) : null}

                    {state.phase === 'generating' && (
                      <div className={s.gen}>
                        <p className={s.eyebrow}>Gerando o vídeo</p>
                        <div className={s.clock}>{clock(elapsed)}</div>
                        <p>de {running.wait[state.duration]}. Pode fechar a aba: o vídeo aparece aqui e no Histórico.</p>
                        <div className={s.bar}><i style={{ width: `${progress}%` }} /></div>
                      </div>
                    )}
                  </div>
                </div>

                {withEnd && !success && state.imagePreview && (
                  <div className={s.ends}>
                    <div className={s.endCard}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <div className={s.th}><img src={state.imagePreview} alt="" /></div>
                      <div><small>Início</small><b>Esta imagem</b></div>
                    </div>
                    <span className={s.arrowLine} />
                    <div className={s.endCard}>
                      <div className={s.th}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {state.end && <img src={state.end.preview} alt="" />}
                      </div>
                      <div><small>Fim</small><b>{state.end ? 'Imagem final' : 'Falta escolher'}</b></div>
                    </div>
                  </div>
                )}

                {success && state.result ? (
                  <div className={s.resultRow}>
                    <div className={s.meta}>
                      MP4{videoDims ? ` · ${videoDims.w} × ${videoDims.h}` : ''} · {state.result.duration} s · sem áudio · {takeName(state.result.take)}
                    </div>
                    <div className={s.links}>
                      <button type="button" className={s.under} onClick={() => void continueFromHere()} disabled={busy}>
                        {busy ? 'Pegando o quadro…' : 'Continuar daqui'}
                      </button>
                      <button type="button" className={s.under} onClick={newTake}>Novo take</button>
                      <a className={`${s.pill} ${s.pillSmall}`} href={downloadHref(state.result.outputUrl)}>Baixar vídeo</a>
                    </div>
                  </div>
                ) : reading && reading.source === 'ai' ? (
                  <div className={s.reading}>
                    <div>
                      <h3>{reading.label} <span>· {SPACE_PT[reading.space] ?? reading.space}</span></h3>
                      {reading.summary && <p>{reading.summary}</p>}
                    </div>
                    <div>
                      <p className={s.alive}>
                        {reading.ambient.length
                          ? <>Ganha vida: <b>{reading.ambient.map(x => AMBIENT_PT[x] ?? x).join(', ')}</b>. A arquitetura fica parada.</>
                          : 'Cena estática: só a câmera se move.'}
                      </p>
                      {reading.reason && <p>{reading.reason}</p>}
                      {reading.isTechnical && (
                        <p>Parece um print sem textura. Para um vídeo fiel, <Link className={s.under} href="/app/generate">renderize antes</Link>.</p>
                      )}
                    </div>
                  </div>
                ) : null}

                {!success && state.phase !== 'generating' && (
                  <div className={s.swap}>
                    <button type="button" className={s.under} onClick={() => fileRef.current?.click()}>Trocar imagem</button>
                    <button type="button" className={s.under} onClick={() => setImportTarget('start')}>Escolher do Histórico</button>
                    <button type="button" className={s.under} onClick={a.clear}>Limpar</button>
                  </div>
                )}
              </>
            )}
          </section>

          {/* ── Direção ── */}
          <aside className={s.controls} aria-label="Direção">
            <div className={`${s.step} ${takesLocked ? s.locked : ''}`}>
              <div className={s.stepHead}><span className={s.num}>01</span><span className={s.eyebrow}>Movimento</span></div>
              {withEnd ? (
                <p className={s.hintLine}>Com outra imagem no fim, a câmera fica parada e a cena vira a outra.</p>
              ) : ranked.length === 0 ? (
                <p className={s.hintLine}>{state.phase === 'reading' ? 'Lendo a imagem para sugerir o movimento…' : 'Envie uma imagem para ver os movimentos.'}</p>
              ) : (
                <ul className={s.takes}>
                  {visibleTakes.map(t => {
                    const note = t === 'fixa' && reading?.ambient.length
                      ? `Só ${listPt(reading.ambient.map(x => AMBIENT_PT[x] ?? x))} se ${reading.ambient.length > 1 ? 'movem' : 'move'}`
                      : TAKES[t].note
                    return (
                      <li key={t}>
                        <button
                          type="button"
                          className={`${s.take} ${t === state.take ? s.on : ''}`}
                          aria-pressed={t === state.take}
                          onClick={() => dispatch({ type: 'take', take: t })}
                        >
                          <svg viewBox="0 0 26 26" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                            <path d={TAKE_ICON[t]} />
                          </svg>
                          <span><span className={s.nm}>{TAKES[t].label}</span><span className={s.nt}>{note}</span></span>
                          {t === suggested ? <span className={s.sug}>Sugerido</span> : <span />}
                        </button>
                      </li>
                    )
                  })}
                  {moreTakes > 0 && (
                    <li>
                      <button type="button" className={`${s.under} ${s.more}`} onClick={() => setShowAllTakes(true)}>
                        Mais {moreTakes} movimento{moreTakes > 1 ? 's' : ''}
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </div>

            <div className={`${s.step} ${locked ? s.locked : ''}`}>
              <div className={s.stepHead}>
                <span className={s.num}>02</span><span className={s.eyebrow}>Termina em</span><span className={s.opt}>opcional</span>
              </div>
              <div className={s.seg}>
                <button type="button" className={!withEnd ? s.on : ''} aria-pressed={!withEnd} onClick={() => dispatch({ type: 'endMode', endMode: 'same' })}>Na mesma cena</button>
                <button type="button" className={withEnd ? s.on : ''} aria-pressed={withEnd} onClick={() => dispatch({ type: 'endMode', endMode: 'other' })}>Em outra imagem</button>
              </div>
              {withEnd ? (
                <div className={s.endSlot}>
                  <div className={s.th}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {state.end && <img src={state.end.preview} alt="" />}
                  </div>
                  <div>
                    <b>{state.end ? (state.end.key ? 'Imagem final' : 'Enviando…') : 'Imagem final'}</b>
                    <p>Mesmo ponto de vista. A câmera vai de uma imagem à outra.</p>
                    <div className={s.slotLinks}>
                      <button type="button" className={s.under} onClick={() => endFileRef.current?.click()}>
                        {state.end ? 'Trocar' : endUpload.isProcessing ? 'Preparando…' : 'Enviar'}
                      </button>
                      <button type="button" className={s.under} onClick={() => setImportTarget('end')}>Do Histórico</button>
                      {state.end && <button type="button" className={s.under} onClick={a.clearEnd}>Remover</button>}
                    </div>
                  </div>
                </div>
              ) : (
                <p className={s.hintLine}>Dia → noite. Print → render. Antes → depois da obra.</p>
              )}
            </div>

            <div className={`${s.step} ${s.stepPair} ${locked ? s.locked : ''}`}>
              <div>
                <div className={s.stepHead}><span className={s.num}>03</span><span className={s.eyebrow}>Formato</span></div>
                <div className={`${s.seg} ${s.segTight}`}>
                  {FORMATS.map(f => (
                    <button key={f.id} type="button" className={state.format === f.id ? s.on : ''} aria-pressed={state.format === f.id}
                      onClick={() => dispatch({ type: 'format', format: f.id })}>{f.label}</button>
                  ))}
                </div>
              </div>
              <div>
                <div className={s.stepHead}><span className={s.num}>04</span><span className={s.eyebrow}>Duração</span></div>
                <div className={`${s.seg} ${s.segTight}`}>
                  {DURATIONS.map(d => (
                    <button key={d} type="button" className={state.duration === d ? s.on : ''} aria-pressed={state.duration === d}
                      onClick={() => dispatch({ type: 'duration', duration: d })}>{d} s</button>
                  ))}
                </div>
              </div>
            </div>
            <p className={`${s.hintLine} ${s.fmtHint}`}>{FORMATS.find(f => f.id === state.format)?.hint}</p>

            <div className={`${s.step} ${locked ? s.locked : ''}`}>
              <div className={s.stepHead}><span className={s.num}>05</span><span className={s.eyebrow}>Motor</span></div>
              <div className={s.seg}>
                {engines.map(e => (
                  <button key={e.id} type="button" className={engine.id === e.id ? s.on : ''} aria-pressed={engine.id === e.id}
                    onClick={() => dispatch({ type: 'engine', engine: e.id })}>
                    {e.name}<small>{e.nodes[state.duration]} nodes</small>
                  </button>
                ))}
              </div>
              <p className={s.hintLine}>{engineNote ?? `${engine.resolution} · pronto em ${engine.wait[state.duration]}.`}</p>
            </div>

            <div className={`${s.step} ${s.noteStep} ${locked ? s.locked : ''}`}>
              <input
                className={s.note} maxLength={200} value={state.note}
                placeholder="Ajuste opcional: câmera mais lenta, fim de tarde…"
                onChange={e => dispatch({ type: 'note', note: e.target.value })}
              />
            </div>

            <div className={s.dock}>
              {state.error && (
                <div className={s.error} role="alert">
                  <span>{state.error}</span>
                  <button type="button" className={s.under} onClick={() => dispatch({ type: 'dismiss' })}>Fechar</button>
                </div>
              )}
              {insufficient && state.phase !== 'generating' && (
                <p className={s.short}>
                  Faltam {(nodeCost - state.credits).toLocaleString('pt-BR')} nodes para este vídeo. <Link className={s.under} href="/app/billing">Ver planos</Link>
                </p>
              )}
              <button type="button" className={`${s.pill} ${s.wide}`} disabled={cta.disabled} onClick={cta.onClick}>
                {cta.label} <span className={s.cost}>{nodeCost} nodes</span>
              </button>
              <div className={s.dockMeta}>
                <span>Pronto em {engine.wait[state.duration]}</span>
                <span>{engine.resolution} · sem áudio</span>
              </div>
            </div>
          </aside>
        </div>

        <VideoGallery
          key={state.generated}
          engines={engines}
          activeId={success ? state.result?.historyId ?? null : null}
          onOpen={openVideo}
        />
      </div>

      <EditV2ImportModal
        open={importTarget !== null}
        onClose={() => setImportTarget(null)}
        onSelect={url => void importFrom(url, importTarget ?? 'start')}
        includeUpscales
      />
    </div>
  )
}

// ── Seus vídeos ──────────────────────────────────────────────────────────────

interface HistoryVideo {
  id: string
  input_url: string
  output_url: string | null
  lighting: string
  cost_credits: number
  status: string
  created_at: string
  settings: { video_type: string | null; camera_motion: string | null; aspect_ratio: string | null; duration: string | null } | null
}

function VideoGallery({ engines, activeId, onOpen }: {
  engines: Animar3EngineView[]
  activeId: string | null
  onOpen: (result: Animar3Result) => void
}) {
  const [items, setItems] = useState<HistoryVideo[] | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch('/api/video/history?limit=12', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : { videos: [] }))
      .then((data: { videos?: HistoryVideo[] }) => {
        if (!cancelled) setItems((data.videos ?? []).filter(v => v.status === 'completed' && v.output_url).slice(0, 8))
      })
      .catch(() => { if (!cancelled) setItems([]) })
    return () => { cancelled = true }
  }, [])

  if (!items || items.length === 0) return null

  return (
    <section className={s.videos}>
      <div className={s.head}>
        <div><p className={s.eyebrow}>Seus vídeos</p><h2>Os últimos takes.</h2></div>
        <Link className={s.under} href="/app/history">Ver no Histórico</Link>
      </div>
      <div className={s.grid}>
        {items.map(v => {
          const set = v.settings
          const duration = (set?.duration ?? v.lighting ?? '').replace(/s$/, '') || '5'
          const engineName = engines.find(e => set?.video_type === `animar3-${e.id}`)?.name
          const date = new Date(v.created_at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
          return (
            <button
              key={v.id} type="button"
              className={`${s.card} ${v.id === activeId ? s.cardOn : ''}`}
              onMouseEnter={() => setHovered(v.id)} onMouseLeave={() => setHovered(h => (h === v.id ? null : h))}
              onClick={() => onOpen({
                outputUrl: v.output_url!, inputUrl: v.input_url, take: set?.camera_motion ?? '',
                format: set?.aspect_ratio ?? '16:9', duration, nodesCharged: v.cost_credits, historyId: v.id,
              })}
            >
              <span className={s.th}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={v.input_url} alt="" loading="lazy" />
                {hovered === v.id && <video src={v.output_url!} autoPlay muted loop playsInline />}
                <span className={s.dur}>0:{duration.padStart(2, '0')}</span>
              </span>
              <b>{takeName(set?.camera_motion ?? '')}</b>
              <small>{engineName ? `${engineName} · ${date}` : date}</small>
            </button>
          )
        })}
      </div>
    </section>
  )
}

