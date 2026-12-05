'use client'

// Planta Humanizada 3.0 — painel enxuto, no molde do Renderizar e do Ampliar 3.0:
//   • a planta é lida ao entrar (grátis): tipo de projeto e ambientes saem da
//     leitura, não de formulário
//   • um controle visual: Estilo (Realista / Clean / Aquarela)
//   • Nomes dos ambientes: desenhados por nós, em vetor, nas posições lidas.
//     Aparecem já sobre a planta original, para conferir ANTES de pagar; dá
//     para renomear e tirar ambiente, antes e depois de gerar, sem custo
//   • link para a Planta clássica

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import InsufficientNodesCta from '@/components/app/InsufficientNodesCta'
import { Segmented } from '@/components/app/glass'
import { uploadDirect } from '@/lib/storage/direct-upload-client'
import { errMsg, jsonOrNull } from '@/lib/http/fetch-json'
import { downloadBlob, svgElementToPngBlob } from '@/lib/apresentar/svg-to-png'
import {
  PLAN3_DEFAULT_STYLE, PLAN3_IMAGE_MIME, PLAN3_MAX_NAME, PLAN3_MAX_SOURCE_BYTES, PLAN3_STYLES,
  type Plan3Reading, type Plan3Room, type Plan3Style,
} from '@/lib/plan3/vocab'
import {
  PLAN3_LABEL_FONT_FACES, labelLineOffsets, layoutPlan3Labels, plan3LabelStyle,
} from '@/lib/plan3/labels'

interface Result {
  url: string
  width: number
  height: number
  /** A saída tem a proporção do original: os nomes caem no lugar. */
  labelsAligned: boolean
}

const EMPTY_READING: Plan3Reading = { projectType: 'apartamento', rooms: [], hasPrintedLabels: false, hasOutdoor: false }

/** Planta + nomes num SVG só: é o que aparece na tela e o que o download assa. */
function PlanCanvas({ src, width, height, rooms, showLabels, svgRef, alt }: {
  src: string
  width: number
  height: number
  rooms: Plan3Room[]
  showLabels: boolean
  svgRef?: React.Ref<SVGSVGElement>
  alt: string
}) {
  const labels = useMemo(
    () => (showLabels ? layoutPlan3Labels(rooms, width, height) : []),
    [rooms, width, height, showLabels],
  )
  return (
    <svg ref={svgRef} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={alt}
      style={{ maxWidth: '100%', maxHeight: '100%', width: 'auto', height: 'auto', borderRadius: 10, display: 'block' }}
      xmlns="http://www.w3.org/2000/svg">
      <image href={src} x={0} y={0} width={width} height={height} preserveAspectRatio="none" />
      {labels.map(l => {
        const off = labelLineOffsets(l)
        return (
          <g key={l.name}>
            {l.lines.map((line, i) => (
              <text key={i} x={l.x} y={l.y + off.name[i]} textAnchor="middle" dominantBaseline="central"
                style={plan3LabelStyle(l.fontSize) as React.CSSProperties}>
                {line.toUpperCase()}
              </text>
            ))}
            {l.area && off.area !== null && (
              <text x={l.x} y={l.y + off.area} textAnchor="middle" dominantBaseline="central"
                style={plan3LabelStyle(l.areaFontSize, 400) as React.CSSProperties}>
                {l.area}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}

export default function Plan3Client({ initialCredits, nodes }: {
  initialCredits: number
  nodes: number
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const [credits, setCredits] = useState(initialCredits)

  const [preview, setPreview] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const [inputUrl, setInputUrl] = useState<string | null>(null)
  const [dims, setDims] = useState<{ width: number; height: number } | null>(null)
  const [reading, setReading] = useState<Plan3Reading>(EMPTY_READING)
  const [readingOk, setReadingOk] = useState(true)
  /** Ambientes como o usuário deixou (renomeados, removidos). */
  const [rooms, setRooms] = useState<Plan3Room[]>([])

  const [style, setStyle] = useState<Plan3Style>(PLAN3_DEFAULT_STYLE)
  const [labelsOn, setLabelsOn] = useState(true)

  const [loading, setLoading] = useState(false)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [result, setResult] = useState<Result | null>(null)
  const [showOriginal, setShowOriginal] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)

  useEffect(() => () => { if (timerRef.current) clearInterval(timerRef.current) }, [])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  // ── Planta: upload direto → preparo + leitura no servidor (sem custo) ─────
  const loadFile = async (file: File) => {
    if (!(PLAN3_IMAGE_MIME as readonly string[]).includes(file.type)) { setError('Envie a planta em JPG, PNG ou WebP.'); return }
    if (file.size > PLAN3_MAX_SOURCE_BYTES) {
      setError(`Imagem muito grande. Máximo ${Math.round(PLAN3_MAX_SOURCE_BYTES / (1024 * 1024))} MB.`)
      return
    }
    setError(null); setResult(null); setShowOriginal(false); setInputUrl(null); setDims(null)
    setReading(EMPTY_READING); setRooms([]); setReadingOk(true)
    setPreview(URL.createObjectURL(file)); setPreparing(true)
    try {
      const { key } = await uploadDirect(file, 'render-source', {}, { confirm: false })
      const res = await fetch('/api/plan3/read', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sourceKey: key }),
      })
      const data = await jsonOrNull(res)
      if (!res.ok || typeof data?.inputUrl !== 'string') throw new Error(errMsg(data, 'Não foi possível preparar a planta.'))
      const r = (data.reading ?? EMPTY_READING) as Plan3Reading
      setInputUrl(data.inputUrl)
      setDims({ width: Number(data.width) || 0, height: Number(data.height) || 0 })
      setReading(r)
      setRooms(Array.isArray(r.rooms) ? r.rooms : [])
      setReadingOk(Boolean(data.readingOk))
      // Planta que já traz os nomes escritos: por padrão o texto dela fica e
      // nós não desenhamos por cima (senão o nome aparece duas vezes).
      setLabelsOn(!r.hasPrintedLabels && Array.isArray(r.rooms) && r.rooms.length > 0)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível preparar a planta.')
      setPreview(null)
    } finally {
      setPreparing(false)
    }
  }

  // Colar (Ctrl+V / ⌘V) em qualquer lugar da tela. Campo de texto fica de fora.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (loading || preparing) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      const item = Array.from(e.clipboardData?.items ?? []).find(i => i.kind === 'file' && i.type.startsWith('image/'))
      const f = item?.getAsFile()
      if (!f) return
      e.preventDefault()
      void loadFile(f)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [loading, preparing])

  // Soltar um arquivo em qualquer ponto do palco.
  const dropHandlers = {
    onDragOver: (e: React.DragEvent) => {
      if (loading || preparing || !e.dataTransfer.types.includes('Files')) return
      e.preventDefault(); setDragging(true)
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault(); setDragging(false)
      const f = e.dataTransfer.files[0]
      if (f && !loading && !preparing) void loadFile(f)
    },
  }

  const renameRoom = (i: number, name: string) =>
    setRooms(prev => prev.map((r, j) => (j === i ? { ...r, name: name.slice(0, PLAN3_MAX_NAME) } : r)))
  const removeRoom = (i: number) => setRooms(prev => prev.filter((_, j) => j !== i))

  // ── Humanizar ─────────────────────────────────────────────────────────────
  const hasRooms = rooms.some(r => r.name.trim())
  const canSubmit = !!inputUrl && !!dims && credits >= nodes && !loading && !preparing
  // Sem saldo, o botão vira caminho para comprar (nada de botão morto).
  const noNodes = !!inputUrl && credits < nodes && !loading

  const handleSubmit = async () => {
    if (!inputUrl || !canSubmit) return
    setLoading(true); setError(null); setElapsedMs(0)
    const startedAt = Date.now()
    timerRef.current = setInterval(() => setElapsedMs(Date.now() - startedAt), 250)
    try {
      const res = await fetch('/api/plan3', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inputUrl,
          style,
          labels: labelsOn && hasRooms,
          reading: readingOk ? { ...reading, rooms: rooms.filter(r => r.name.trim()) } : null,
        }),
      })
      const data = await jsonOrNull(res)
      if (typeof data?.totalBalance === 'number') setCredits(data.totalBalance)
      if (!res.ok || typeof data?.url !== 'string') { setError(errMsg(data, 'Não conseguimos humanizar agora.')); return }
      setResult({
        url: data.url,
        width: Number(data.width) || dims!.width,
        height: Number(data.height) || dims!.height,
        labelsAligned: data.labelsAligned === true,
      })
      setShowOriginal(false)
      if (typeof data.totalBalance !== 'number') setCredits(c => c - nodes)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha de conexão. Nenhum node foi cobrado.')
    } finally {
      if (timerRef.current) clearInterval(timerRef.current)
      setLoading(false)
    }
  }

  // Com nomes, o download assa o SVG (planta + nomes, com a Geist embutida).
  // Sem nomes, baixa a imagem como está pelo proxy (atributo download não vale
  // para outro domínio).
  const resultLabels = !!result && labelsOn && hasRooms && result.labelsAligned
  const handleDownload = async () => {
    if (!result || downloading) return
    setDownloading(true)
    const name = `spacenode-planta-humanizada-${result.width}x${result.height}.png`
    try {
      if (resultLabels && svgRef.current) {
        const blob = await svgElementToPngBlob(svgRef.current, result.width, result.height, 1, PLAN3_LABEL_FONT_FACES)
        downloadBlob(blob, name)
        return
      }
      throw new Error('sem nomes')
    } catch {
      const a = document.createElement('a')
      a.href = `/api/download?url=${encodeURIComponent(result.url)}&filename=${encodeURIComponent(name)}`
      a.download = name
      document.body.appendChild(a); a.click(); a.remove()
    } finally {
      setDownloading(false)
    }
  }

  const elapsedS = Math.floor(elapsedMs / 1000)
  const styleHint = PLAN3_STYLES.find(s => s.id === style)?.hint
  const showingResult = !!result && !showOriginal

  return (
    <div className={`spn-tool spn-render-workspace${result ? ' spn-render-workspace--result' : ''}`}>
      <div className="spn-tool-panel spn-glass">
        <div className="spn-render-controls">
          <div className="spn-tool-panel-body" style={S.panelBody}>
            <div style={S.topbar}>
              <span style={S.pageTitle}>PLANTA HUMANIZADA 3.0</span>
              <Link href="/app/billing" className="spn-balance spn-glass spn-glass--raised" style={{ textDecoration: 'none' }}>
                <span className="spn-balance-dot" aria-hidden />
                <b>{credits}</b> nodes
              </Link>
            </div>
            <Link href="/app/apresentar/planta-humanizada?classico=1" className="spn-pill" style={S.switchPill}>
              Planta clássica →
            </Link>

            <div className="spn-field">
              <span className="spn-field-label">Estilo</span>
              <Segmented
                label="Estilo"
                value={style}
                onChange={setStyle}
                items={PLAN3_STYLES.map(s => ({ value: s.id, label: s.label, disabled: loading, title: s.hint }))}
              />
              {styleHint && <p className="spn-hint" style={{ marginTop: 8 }}>{styleHint}</p>}
            </div>

            <div className="spn-field">
              <span className="spn-field-label">Nomes dos ambientes</span>
              <Segmented
                label="Nomes dos ambientes"
                value={labelsOn ? 'on' : 'off'}
                onChange={v => setLabelsOn(v === 'on')}
                items={[
                  { value: 'on', label: 'Desenhar', disabled: loading || !hasRooms, title: hasRooms ? undefined : 'Nenhum ambiente lido nesta planta' },
                  { value: 'off', label: 'Sem nomes', disabled: loading },
                ]}
              />
              {inputUrl && reading.hasPrintedLabels && (
                <p className="spn-hint" style={{ marginTop: 8 }}>
                  {labelsOn
                    ? 'A planta já traz nomes escritos: o texto dela sai e os nossos entram no lugar.'
                    : 'A planta já traz nomes escritos: eles ficam como estão.'}
                </p>
              )}
            </div>

            {labelsOn && rooms.length > 0 && (
              <div className="spn-field">
                <span className="spn-field-label">Ambientes lidos · {rooms.length}</span>
                <div style={S.roomList}>
                  {rooms.map((r, i) => (
                    <div key={i} style={S.roomRow}>
                      <input
                        className="spn-input"
                        style={S.roomInput}
                        value={r.name}
                        maxLength={PLAN3_MAX_NAME}
                        aria-label={`Nome do ambiente ${i + 1}`}
                        onChange={e => renameRoom(i, e.target.value)}
                        disabled={loading}
                      />
                      {r.area && <span style={S.roomArea}>{r.area}</span>}
                      <button type="button" style={S.remove} aria-label={`Tirar ${r.name}`} onClick={() => removeRoom(i)} disabled={loading}>×</button>
                    </div>
                  ))}
                </div>
                <p className="spn-hint" style={{ marginTop: 8 }}>Renomear ou tirar um ambiente não custa nada, nem depois de gerar.</p>
              </div>
            )}

            {inputUrl && !readingOk ? (
              <p className="spn-hint">
                Não conseguimos ler os ambientes desta planta. Você ainda pode humanizar; os nomes ficam de fora.
              </p>
            ) : (
              <p className="spn-hint">
                A planta define os ambientes. Paredes, portas e janelas ficam onde estão.
              </p>
            )}
          </div>
        </div>

        <div className="spn-dock spn-glass spn-glass--chrome">
          {error && <div className="spn-error" role="alert" style={{ marginBottom: 10 }}>{error}</div>}
          {noNodes ? (
            <InsufficientNodesCta needed={nodes} available={credits} />
          ) : (
            <div className="spn-cost">
              <div className="spn-cost-figures">
                <div className="spn-cost-main">{nodes} nodes</div>
                <div className="spn-cost-sub">
                  {!preview ? 'envie uma planta para começar' : preparing ? 'lendo a planta…' : `Saldo: ${credits} nodes`}
                </div>
              </div>
              <button type="button" className="spn-cta" onClick={handleSubmit} disabled={!canSubmit}>
                {loading ? `Humanizando · ${elapsedS}s` : result ? 'Humanizar de novo' : 'Humanizar'}
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="spn-glass spn-render-stage" style={{ ...S.stage, ...(dragging && preview ? S.stageOn : null) }} {...dropHandlers}>
        <div style={S.stageBody}>
          <div style={S.topbar}>
            <span style={S.pageTitle}>{result ? (showOriginal ? 'ORIGINAL' : 'RESULTADO') : 'PLANTA'}</span>
            <span style={{ display: 'flex', gap: 14 }}>
              {preview && !loading && !preparing && (
                <button type="button" style={S.linkBtn} onClick={() => fileRef.current?.click()}>trocar planta</button>
              )}
              {result && (
                <button type="button" style={S.linkBtn} onClick={() => setShowOriginal(v => !v)}>
                  {showOriginal ? 'ver resultado' : 'ver original'}
                </button>
              )}
              {result && (
                <button type="button" style={S.linkBtn} onClick={handleDownload} disabled={downloading}>
                  {downloading ? 'baixando…' : 'baixar ↓'}
                </button>
              )}
            </span>
          </div>

          {preview ? (
            <div style={S.frame}>
              {showingResult ? (
                <PlanCanvas src={result.url} width={result.width} height={result.height} rooms={rooms}
                  showLabels={resultLabels} svgRef={svgRef} alt="Planta humanizada" />
              ) : dims && dims.width > 0 ? (
                <PlanCanvas src={preview} width={dims.width} height={dims.height} rooms={rooms}
                  showLabels={labelsOn && hasRooms && !result} alt="Planta enviada" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview} alt="Planta enviada" style={S.img} />
              )}
              {(loading || preparing) && (
                <div style={S.overlay} role="status">
                  <span>{preparing ? 'Lendo a planta…' : `Humanizando… ${elapsedS}s`}</span>
                  {loading && <span style={{ fontSize: 11, opacity: 0.7 }}>costuma levar até 1 minuto</span>}
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              style={{ ...S.drop, ...(dragging ? S.dropOn : null) }}
              onClick={() => fileRef.current?.click()}
            >
              <b>Envie a planta baixa técnica</b>
              <span>Arraste aqui, clique para escolher ou cole (Ctrl+V / ⌘V)</span>
              <span style={{ fontSize: 11.5, color: 'var(--color-text-tertiary)' }}>Export do CAD, do SketchUp ou do Revit · JPG, PNG ou WebP até 15 MB</span>
            </button>
          )}

          {result && !showOriginal && (
            <div style={S.metaRow}>
              <span className="spn-hint" style={{ marginTop: 0 }}>
                {result.width.toLocaleString('pt-BR')} × {result.height.toLocaleString('pt-BR')} px
                {labelsOn && hasRooms && !result.labelsAligned
                  ? ' · a imagem saiu com outro enquadramento, então os nomes ficaram de fora para não cair no cômodo errado'
                  : ''}
              </span>
              <span style={{ display: 'flex', gap: 14 }}>
                <a style={S.linkBtn} href={`/app/upscale?source=${encodeURIComponent(result.url)}`}>ampliar →</a>
              </span>
            </div>
          )}

          {!result && labelsOn && hasRooms && dims && !preparing && (
            <span className="spn-hint" style={{ marginTop: 0 }}>
              Os nomes aparecem onde vão ficar. Confira antes de humanizar.
            </span>
          )}

          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }}
            onChange={e => { const f = e.target.files?.[0]; if (f) void loadFile(f); e.target.value = '' }} />
        </div>
      </div>
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  panelBody: { display: 'flex', flexDirection: 'column', gap: 16 },
  topbar: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexShrink: 0 },
  pageTitle: { fontSize: 10, letterSpacing: '0.24em', textTransform: 'uppercase', color: 'var(--color-text-tertiary)', fontWeight: 600 },
  switchPill: { alignSelf: 'flex-start', fontSize: 11, padding: '5px 12px', textDecoration: 'none', whiteSpace: 'nowrap', marginTop: -6 },
  roomList: { display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 260, overflowY: 'auto', paddingRight: 2 },
  roomRow: { display: 'flex', alignItems: 'center', gap: 8 },
  roomInput: { flex: 1, minWidth: 0, fontSize: 12, padding: '6px 9px' },
  roomArea: { fontSize: 10.5, color: 'var(--color-text-tertiary)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
  remove: { fontSize: 14, color: 'var(--color-text-tertiary)', background: 'none', border: 'none', cursor: 'pointer', padding: '0 2px', lineHeight: 1 },
  linkBtn: { fontSize: 11, color: 'var(--color-text-tertiary)', background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', textDecoration: 'none' },
  stage: { minHeight: 0, borderRadius: 'var(--r-card)', overflow: 'hidden', display: 'flex', flexDirection: 'column' },
  stageBody: { flex: 1, minHeight: 0, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 14 },
  frame: { position: 'relative', flex: 1, minHeight: 280, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  img: { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: 10 },
  overlay: { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, background: 'rgba(0,0,0,0.45)', color: '#fff', fontSize: 13, borderRadius: 10, fontVariantNumeric: 'tabular-nums' },
  stageOn: { outline: '1px dashed var(--color-border-focus)', outlineOffset: -6 },
  drop: { flex: 1, minHeight: 280, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, border: '1px dashed var(--glass-line-strong)', borderRadius: 12, background: 'transparent', color: 'var(--color-text-secondary)', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13 },
  dropOn: { borderColor: 'var(--color-border-focus)', background: 'var(--color-chip-hover)' },
  metaRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' },
}
