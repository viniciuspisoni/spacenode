'use client'

// Ampliar 3.0 — painel enxuto, no molde do Renderizar 3.0:
//   • uma escolha só: 2× ou 4×, pelo mesmo preço. Imagem acima de 4096 px
//     deixa as duas apagadas, com o motivo, antes do envio. No 4× acima de
//     2048 px a imagem é reduzida antes, para sair em 8K (lib/upscale3/scale)
//   • o tamanho que sai, em pixels (a língua de quem entrega prancha), com o
//     rótulo 4K / 8K quando a saída chega lá
//   • nada de objetivo, modo ou "Realçar": o motor é um só, e o servidor
//     reconhece planta e desenho técnico sozinho (lib/upscale3/config)
//   • link para o Ampliar clássico, que ainda tem o Aprimorar sem ampliar

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import UpscaleCompare from '@/components/app/UpscaleCompare'
import InsufficientNodesCta from '@/components/app/InsufficientNodesCta'
import PushOptIn from '@/components/pwa/PushOptIn'
import { isLongUpscale } from '@/lib/push/payload'
import { RetocarImportModal } from '@/components/spaces/RetocarImportModal'
import { Segmented } from '@/components/app/glass'
import { uploadDirect } from '@/lib/storage/direct-upload-client'
import { errMsg, jsonOrNull } from '@/lib/http/fetch-json'
import { urlToFile } from '@/lib/http/url-to-file'
import {
  UPSCALE3_FACTORS, UPSCALE3_MAX_INPUT_SIDE, UPSCALE3_MAX_OUTPUT_SIDE, UPSCALE3_MAX_SOURCE_BYTES,
  engineMaxInputSide, fitsUpscale3, reducedBeforeUpscale, resolutionTag, resultDims,
  type Upscale3Dims, type Upscale3Factor,
} from '@/lib/upscale3/scale'

const IMAGE_MIME = ['image/jpeg', 'image/png', 'image/webp']

interface Result {
  url: string
  width: number
  height: number
  bytes: number | null
  /** Foto/render/print em JPEG q95; desenho técnico em PNG (lib/upscale3/config). */
  format: 'png' | 'jpeg'
  factor: Upscale3Factor
  lineArt: boolean
}

const px = (n: number) => n.toLocaleString('pt-BR')

function fileSize(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${px(Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`
}

export default function Ampliar3Client({ initialCredits, nodes, sourceUrl }: {
  initialCredits: number
  nodes: number
  /** URL https de uma imagem do Histórico a pré-carregar (botão "Ampliar"). */
  sourceUrl?: string
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const [credits, setCredits] = useState(initialCredits)

  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [dims, setDims] = useState<Upscale3Dims | null>(null)
  const [dragging, setDragging] = useState(false)
  const [importing, setImporting] = useState(false)
  const [showImport, setShowImport] = useState(false)

  const [factor, setFactor] = useState<Upscale3Factor>(2)
  const [loading, setLoading] = useState(false)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)

  useEffect(() => () => { if (timerRef.current) clearInterval(timerRef.current) }, [])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  // ── Imagem ────────────────────────────────────────────────────────────────
  const loadFile = (f: File) => {
    if (!IMAGE_MIME.includes(f.type)) { setError('Envie JPG, PNG ou WebP.'); return }
    if (f.size > UPSCALE3_MAX_SOURCE_BYTES) {
      setError(`Imagem muito grande. Máximo ${Math.round(UPSCALE3_MAX_SOURCE_BYTES / (1024 * 1024))} MB.`)
      return
    }
    setError(null); setResult(null); setDims(null); setFile(f)
    const url = URL.createObjectURL(f)
    setPreview(url)
    const img = new Image()
    img.onload = () => {
      const d = { width: img.naturalWidth, height: img.naturalHeight }
      // As duas escalas valem juntas (ou nenhuma): a escolhida segue valendo.
      setDims(d)
    }
    img.src = url
  }

  // Pré-carga via ?source= (botão "Ampliar" do Histórico). Roda uma vez.
  const preloadedRef = useRef(false)
  useEffect(() => {
    if (preloadedRef.current || !sourceUrl || !/^https:\/\//i.test(sourceUrl)) return
    preloadedRef.current = true
    void (async () => {
      setImporting(true)
      try { loadFile(await urlToFile(sourceUrl)) } catch { setError('Não foi possível carregar a imagem selecionada.') } finally { setImporting(false) }
    })()
  }, [sourceUrl])

  const handleImportPick = async (picked: { url: string }) => {
    setShowImport(false); setImporting(true); setError(null)
    try { loadFile(await urlToFile(picked.url)) } catch { setError('Não foi possível importar a imagem do histórico.') } finally { setImporting(false) }
  }

  // Colar (Ctrl+V / ⌘V) em qualquer lugar da tela: o print vai direto da área
  // de transferência, sem salvar arquivo. Campo de texto com foco fica de fora.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (loading) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      const item = Array.from(e.clipboardData?.items ?? []).find(i => i.kind === 'file' && i.type.startsWith('image/'))
      const f = item?.getAsFile()
      if (!f) return
      e.preventDefault()
      loadFile(f)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [loading])

  // Soltar um arquivo em qualquer ponto do palco, com ou sem imagem carregada.
  const dropHandlers = {
    onDragOver: (e: React.DragEvent) => {
      if (loading || !e.dataTransfer.types.includes('Files')) return
      e.preventDefault(); setDragging(true)
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault(); setDragging(false)
      const f = e.dataTransfer.files[0]
      if (f && !loading) loadFile(f)
    },
  }

  const resetImage = () => {
    setFile(null); setPreview(null); setDims(null); setResult(null); setError(null)
    if (fileRef.current) fileRef.current.value = ''
  }

  // ── Ampliar ───────────────────────────────────────────────────────────────
  const fits = dims ? fitsUpscale3(dims) : true
  const noneFits = dims !== null && !fits
  const canSubmit = !!file && !!dims && fits && credits >= nodes && !loading && !importing
  // Sem saldo, o botão vira caminho para comprar (nada de botão morto). Não há
  // escala mais barata para oferecer: 2× e 4× custam o mesmo.
  const noNodes = !!file && fits && credits < nodes && !loading

  const handleSubmit = async () => {
    if (!file || !canSubmit) return
    setLoading(true); setError(null); setResult(null); setElapsedMs(0)
    const startedAt = Date.now()
    timerRef.current = setInterval(() => setElapsedMs(Date.now() - startedAt), 250)
    try {
      // A imagem sobe direto pro Storage; a rota recebe só a chave.
      const { key } = await uploadDirect(file, 'upscale-source', {}, { confirm: false })
      const res = await fetch('/api/upscale3', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceKey: key, factor }),
      })
      const data = await jsonOrNull(res)
      if (typeof data?.totalBalance === 'number') setCredits(data.totalBalance)
      if (!res.ok || typeof data?.url !== 'string') { setError(errMsg(data, 'Não conseguimos ampliar esta imagem agora.')); return }
      setResult({
        url: data.url,
        width: Number(data.width) || 0,
        height: Number(data.height) || 0,
        bytes: typeof data.bytes === 'number' ? data.bytes : null,
        format: data.format === 'jpeg' ? 'jpeg' : 'png',
        factor,
        lineArt: data.sourceKind === 'line-art',
      })
      if (typeof data.totalBalance !== 'number') setCredits(c => c - nodes)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha de conexão. Nenhum node foi cobrado.')
    } finally {
      if (timerRef.current) clearInterval(timerRef.current)
      setLoading(false)
    }
  }

  // O atributo download é ignorado em URL de outro domínio: baixa o blob (o
  // CDN do fal libera CORS) e, se falhar, passa pelo proxy /api/download.
  const handleDownload = async () => {
    if (!result || downloading) return
    setDownloading(true)
    const name = `spacenode-ampliada-${result.width}x${result.height}.${result.format === 'jpeg' ? 'jpg' : 'png'}`
    try {
      const res = await fetch(result.url)
      if (!res.ok) throw new Error(String(res.status))
      const href = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = href; a.download = name
      document.body.appendChild(a); a.click(); a.remove()
      URL.revokeObjectURL(href)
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
  const projected = dims && fits ? resultDims(dims, factor) : null
  const projectedTag = projected ? resolutionTag(projected) : null
  const reduced = !!dims && fits && reducedBeforeUpscale(dims, factor)
  const resultTag = result ? resolutionTag(result) : null

  return (
    <div className={`spn-tool spn-render-workspace${result ? ' spn-render-workspace--result' : ''}`}>
      <div className="spn-tool-panel spn-glass">
        <div className="spn-render-controls">
          <div className="spn-tool-panel-body" style={S.panelBody}>
            <div style={S.topbar}>
              <span style={S.pageTitle}>AMPLIAR 3.0</span>
              <Link href="/app/billing" className="spn-balance spn-glass spn-glass--raised" style={{ textDecoration: 'none' }}>
                <span className="spn-balance-dot" aria-hidden />
                <b>{credits}</b> nodes
              </Link>
            </div>
            <Link href="/app/upscale?classico=1" className="spn-pill" style={S.switchPill}>
              Ampliar clássico →
            </Link>

            <div className="spn-field">
              <span className="spn-field-label">Escala</span>
              <Segmented
                label="Escala"
                value={String(factor) as '2' | '4'}
                onChange={v => setFactor(Number(v) as Upscale3Factor)}
                items={UPSCALE3_FACTORS.map(f => {
                  const over = dims ? !fitsUpscale3(dims) : false
                  const out = dims ? resultDims(dims, f) : null
                  const tag = out ? resolutionTag(out) : null
                  return {
                    value: String(f) as '2' | '4',
                    label: `${f}×`,
                    disabled: over || loading,
                    title: over
                      ? `Aceita até ${px(UPSCALE3_MAX_INPUT_SIDE)} px no lado maior`
                      : out ? `${px(out.width)} × ${px(out.height)} px${tag ? ` · ${tag}` : ''}` : undefined,
                  }
                })}
              />
            </div>

            {projected && (
              <div className="spn-glass spn-glass--raised" style={S.outRow}>
                <span style={{ fontSize: 11.5, color: 'var(--color-text-tertiary)' }}>Resultado</span>
                <span style={S.outValue}>
                  {px(projected.width)} × {px(projected.height)} px
                  {projectedTag && <span style={S.tag}>{projectedTag}</span>}
                </span>
              </div>
            )}

            {reduced && (
              <p className="spn-hint" style={{ marginTop: -8 }}>
                No 4×, a imagem é ajustada para {px(engineMaxInputSide(factor))} px no lado maior antes de
                ampliar, para sair com {px(UPSCALE3_MAX_OUTPUT_SIDE)} px.
              </p>
            )}

            {noneFits ? (
              <p className="spn-hint" style={{ color: 'var(--color-error)' }}>
                Esta imagem já passa de {px(UPSCALE3_MAX_INPUT_SIDE)} px no lado maior. O Ampliar entrega
                até {px(UPSCALE3_MAX_OUTPUT_SIDE)} px.
              </p>
            ) : (
              <p className="spn-hint">
                Mais pixels, a mesma imagem: geometria, cores e materiais ficam como estão.
                Plantas e desenhos técnicos são reconhecidos sozinhos.
              </p>
            )}

            <button type="button" className="spn-ghost" style={S.importBtn}
              onClick={() => setShowImport(true)} disabled={importing || loading}>
              {importing ? 'Importando…' : 'Importar do histórico'}
            </button>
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
                  {file ? `Saldo: ${credits} nodes` : 'envie uma imagem para começar'}
                </div>
              </div>
              <button type="button" className="spn-cta" onClick={handleSubmit} disabled={!canSubmit}>
                {loading ? `Ampliando · ${elapsedS}s` : 'Ampliar'}
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="spn-glass spn-render-stage" style={{ ...S.stage, ...(dragging && preview ? S.stageOn : null) }} {...dropHandlers}>
        <div style={S.stageBody}>
          <div style={S.topbar}>
            <span style={S.pageTitle}>{result ? 'RESULTADO' : 'IMAGEM'}</span>
            <span style={{ display: 'flex', gap: 14 }}>
              {preview && !loading && (
                <button type="button" style={S.linkBtn} onClick={() => fileRef.current?.click()}>trocar imagem</button>
              )}
              {result && (
                <button type="button" style={S.linkBtn} onClick={handleDownload} disabled={downloading}>
                  {downloading ? 'baixando…' : 'baixar ↓'}
                </button>
              )}
            </span>
          </div>

          {result && preview && dims ? (
            <>
              <UpscaleCompare
                beforeUrl={preview}
                afterUrl={result.url}
                aspect={dims.width / dims.height}
                outputWidth={result.width}
                outputHeight={result.height}
                beforeLabel="Original"
                afterLabel="Ampliada"
              />
              <div style={S.metaRow}>
                <span className="spn-hint" style={{ marginTop: 0 }}>
                  {px(result.width)} × {px(result.height)} px · {resultTag ?? `${result.factor}×`}
                  {` · ${result.format === 'jpeg' ? 'JPG' : 'PNG'}`}
                  {result.bytes ? ` · ${fileSize(result.bytes)}` : ''}
                  {result.lineArt ? ' · desenho técnico' : ''}
                </span>
                <span style={{ display: 'flex', gap: 14 }}>
                  <a style={S.linkBtn} href={`/app/editar?source=${encodeURIComponent(result.url)}`}>editar →</a>
                  <button type="button" style={S.linkBtn} onClick={resetImage}>ampliar outra</button>
                </span>
              </div>
            </>
          ) : preview ? (
            <div style={S.frame}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={preview} alt="Imagem a ampliar" style={S.img} />
              {loading && (
                <div style={S.overlay} role="status">
                  <span>Ampliando… {elapsedS}s</span>
                  <span style={{ fontSize: 11, opacity: 0.7 }}>costuma levar até 1 minuto</span>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              style={{ ...S.drop, ...(dragging ? S.dropOn : null) }}
              onClick={() => fileRef.current?.click()}
            >
              <b>{importing ? 'Carregando a imagem…' : 'Envie a imagem que quer ampliar'}</b>
              <span>Arraste aqui, clique para escolher ou cole (Ctrl+V / ⌘V)</span>
              <span style={{ fontSize: 11.5, color: 'var(--color-text-tertiary)' }}>Render, foto ou planta · JPG, PNG ou WebP até 15 MB</span>
            </button>
          )}

          {file && dims && !result && (
            <span className="spn-hint" style={{ marginTop: 0 }}>
              {px(dims.width)} × {px(dims.height)} px · {fileSize(file.size)}
            </span>
          )}

          {/* Saída em 4K/8K (a que demora), depois do clique em Ampliar:
              oferta de aviso (Web Push). Mesma regra do servidor para decidir
              se avisa (isLongUpscale, em lib/push/payload). */}
          <PushOptIn active={loading && !!projected && isLongUpscale(projected)} what="imagem" />

          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }}
            onChange={e => { const f = e.target.files?.[0]; if (f) loadFile(f); e.target.value = '' }} />
        </div>
      </div>

      {showImport && (
        <RetocarImportModal onClose={() => setShowImport(false)} onPick={handleImportPick} />
      )}
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  panelBody: { display: 'flex', flexDirection: 'column', gap: 16 },
  topbar: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexShrink: 0 },
  pageTitle: { fontSize: 10, letterSpacing: '0.24em', textTransform: 'uppercase', color: 'var(--color-text-tertiary)', fontWeight: 600 },
  switchPill: { alignSelf: 'flex-start', fontSize: 11, padding: '5px 12px', textDecoration: 'none', whiteSpace: 'nowrap', marginTop: -6 },
  outRow: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, padding: '10px 12px', borderRadius: 'var(--r-inner)', marginTop: -4 },
  outValue: { fontSize: 13, fontWeight: 560, color: 'var(--color-text-primary)', fontVariantNumeric: 'tabular-nums', display: 'inline-flex', alignItems: 'baseline', gap: 8 },
  tag: { fontSize: 10, fontWeight: 600, letterSpacing: '0.08em', padding: '2px 7px', borderRadius: 999, border: '1px solid var(--glass-line-strong)', color: 'var(--color-text-primary)', lineHeight: 1.3 },
  importBtn: { width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 },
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
