'use client'

// Editar 3.0 — a tela aprovada pelo dono em 02/12 (canvas "Editar 3.0 — tela"):
//   1. Pedir: a imagem no palco e uma caixa "diga o que mudar", com atalhos
//      que só preenchem o texto e a amostra opcional
//   2. Conferir: a IA diz o que entendeu ("Vou …"), a área aparece em azul e o
//      botão mostra o preço. Errou? "Não é isso" e um clique no objeto certo
//      (clique + o alvo do pedido → SAM 3, bench de 04/12) ou o pincel. Nada é
//      cobrado aqui.
//   3. Escolher: as opções lado a lado, "Usar esta" vira a nova base e entra
//      nas versões; "Tentar de novo" custa o mesmo que o pedido
// Marcar à mão é opcional e fica num canto do palco.

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { uploadDirect } from '@/lib/storage/direct-upload-client'
import CompareSlider from './CompareSlider'
import { shrinkImageFile } from '@/lib/browser/shrink-image'

const IMAGE_MIME = ['image/jpeg', 'image/png', 'image/webp']
const SELECT_RGBA = 'rgba(156, 195, 255, 0.45)'
const SHORTCUTS = [
  'Trocar o piso por ',
  'Pintar a parede de ',
  'Remover ',
  'Acender as luminárias, clima de noite',
  'Deixar a imagem mais clara',
]

type Tool = 'none' | 'click' | 'brush' | 'eraser'
type Click = [number, number]
/** O mesmo teto do servidor (EDIT3_MAX_CLICKS). */
const MAX_CLICKS = 8

interface Plan {
  kind: string
  label: string
  nodes: number
  options: number
  /** Áreas separadas (Móvel): cada uma no seu recorte, 1 resultado. */
  areas?: number
  resumo: string
  maskUrl: string | null
  paintHex: string | null
  darker: boolean
}

interface Version { url: string; label: string }
interface Output { url: string; jobId: string | null; attempt: number }

function downloadImage(url: string) {
  const name = 'spacenode-edicao.png'
  const a = document.createElement('a')
  a.href = `/api/download?url=${encodeURIComponent(url)}&filename=${encodeURIComponent(name)}`
  a.download = name
  document.body.appendChild(a); a.click(); document.body.removeChild(a)
}

export default function Edit3Client({ initialCredits, initialSource = null }: { initialCredits: number; initialSource?: string | null }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const sampleRef = useRef<HTMLInputElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const viewRef = useRef<HTMLCanvasElement>(null)
  /** Máscara no tamanho natural da imagem: branco opaco = selecionado. */
  const maskRef = useRef<HTMLCanvasElement | null>(null)
  const drawingRef = useRef(false)

  const [credits, setCredits] = useState(initialCredits)
  const [baseUrl, setBaseUrl] = useState<string | null>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [versions, setVersions] = useState<Version[]>([])

  const [instruction, setInstruction] = useState('')
  const [sample, setSample] = useState<{ url: string; name: string } | null>(null)
  const [uploadingSample, setUploadingSample] = useState(false)

  const [plan, setPlan] = useState<Plan | null>(null)
  const [planning, setPlanning] = useState(false)
  const [tool, setTool] = useState<Tool>('none')
  const [drawn, setDrawn] = useState(false)
  /** Cliques no objeto, de 0 a 1 na imagem. Cada clique confere de novo. */
  const [clicks, setClicks] = useState<Click[]>([])

  const [editing, setEditing] = useState(false)
  const [outputs, setOutputs] = useState<Output[]>([])
  const [showOriginal, setShowOriginal] = useState(false)
  /** Comparar: escolhendo na lista de versões (picking) e o par escolhido (URLs, A e B). */
  const [picking, setPicking] = useState(false)
  const [compare, setCompare] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // ── Máscara: desenho no canvas de exibição ────────────────────────────────
  const redraw = useCallback(() => {
    const view = viewRef.current, img = imgRef.current, mask = maskRef.current
    if (!view || !img) return
    const rect = img.getBoundingClientRect()
    view.width = Math.max(1, Math.round(rect.width))
    view.height = Math.max(1, Math.round(rect.height))
    const ctx = view.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, view.width, view.height)
    if (outputs.length) return
    if (mask) {
      ctx.drawImage(mask, 0, 0, view.width, view.height)
      ctx.globalCompositeOperation = 'source-in'
      ctx.fillStyle = SELECT_RGBA
      ctx.fillRect(0, 0, view.width, view.height)
      ctx.globalCompositeOperation = 'source-over'
    }
    // Pontos dos cliques: branco com contorno escuro, visível em qualquer fundo.
    for (const [x, y] of clicks) {
      ctx.beginPath()
      ctx.arc(x * view.width, y * view.height, 6, 0, Math.PI * 2)
      ctx.fillStyle = '#fff'
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)'
      ctx.stroke()
    }
  }, [outputs.length, clicks])

  useEffect(() => {
    redraw()
    const onResize = () => redraw()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [redraw, plan, baseUrl])

  const ensureMask = () => {
    if (!size) return null
    if (!maskRef.current || maskRef.current.width !== size.w || maskRef.current.height !== size.h) {
      const c = document.createElement('canvas')
      c.width = size.w; c.height = size.h
      maskRef.current = c
    }
    return maskRef.current
  }

  /** Carrega a máscara do servidor (preto/branco) como alfa no canvas da máscara. */
  const loadMask = useCallback(async (url: string) => {
    if (!size) return
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.src = url
    await img.decode()
    const tmp = document.createElement('canvas')
    tmp.width = size.w; tmp.height = size.h
    const t = tmp.getContext('2d')!
    t.drawImage(img, 0, 0, size.w, size.h)
    const data = t.getImageData(0, 0, size.w, size.h)
    for (let i = 0; i < data.data.length; i += 4) {
      const on = data.data[i] > 127
      data.data[i] = data.data[i + 1] = data.data[i + 2] = 255
      data.data[i + 3] = on ? 255 : 0
    }
    t.putImageData(data, 0, 0)
    maskRef.current = tmp
    redraw()
  }, [size, redraw])

  const paintAt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const view = viewRef.current, mask = ensureMask()
    if (!view || !mask || tool === 'none') return
    const rect = view.getBoundingClientRect()
    const x = ((e.clientX - rect.left) / rect.width) * mask.width
    const y = ((e.clientY - rect.top) / rect.height) * mask.height
    const ctx = mask.getContext('2d')!
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over'
    ctx.fillStyle = '#fff'
    ctx.beginPath()
    ctx.arc(x, y, Math.min(mask.width, mask.height) * 0.025, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalCompositeOperation = 'source-over'
    setDrawn(true)
    redraw()
  }

  const maskDataUrl = (): string | null => {
    const mask = maskRef.current
    if (!mask || !drawn) return null
    const out = document.createElement('canvas')
    out.width = mask.width; out.height = mask.height
    const ctx = out.getContext('2d')!
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, out.width, out.height)
    ctx.drawImage(mask, 0, 0)
    return out.toDataURL('image/png')
  }

  const resetSelection = () => {
    setPlan(null); setDrawn(false); setTool('none'); setClicks([])
    maskRef.current = null
    redraw()
  }

  /** Clique no objeto: guarda o ponto e confere de novo com ele (grátis). */
  const addClick = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const view = viewRef.current
    if (!view || preparing || planning || editing) return
    const rect = view.getBoundingClientRect()
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height))
    const next = [...clicks, [x, y] as Click].slice(-MAX_CLICKS)
    setClicks(next)
    // O clique substitui a marcação à mão: a área sai do clique.
    setDrawn(false)
    if (instruction.trim().length < 3) { setNotice('Agora diga o que mudar e confira.'); return }
    void handlePlan({ clicks: next })
  }

  // ── Imagem ────────────────────────────────────────────────────────────────
  const handleFile = (file: File) => {
    if (!IMAGE_MIME.includes(file.type)) { setError('Envie JPG, PNG ou WebP.'); return }
    return prepareSource(URL.createObjectURL(file), async () => {
      // Arquivo grande (render 4K em PNG): reduz no navegador até 4096 px, o
      // mesmo teto do servidor. Sem isso o upload passa do limite da área.
      const ready = await shrinkImageFile(file, { maxSide: 4096, maxBytes: 14 * 1024 * 1024 })
      const { key } = await uploadDirect(ready, 'render-source', {}, { confirm: false })
      return { sourceKey: key }
    })
  }

  async function prepareSource(preview: string, body: () => Promise<{ sourceKey: string } | { sourceUrl: string }>) {
    setError(null); setNotice(null); setOutputs([]); resetSelection(); setVersions([])
    setPreparing(true); setBaseUrl(preview); setSize(null)
    try {
      const res = await fetch('/api/edit3/prepare', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(await body()),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.inputUrl) throw new Error(data?.error ?? 'Não foi possível preparar a imagem.')
      setBaseUrl(data.inputUrl)
      setSize({ w: data.width, h: data.height })
      setVersions([{ url: data.inputUrl, label: 'Original' }])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível preparar a imagem.')
      setBaseUrl(null)
    } finally {
      setPreparing(false)
    }
  }

  // Imagem vinda do Histórico (?source=): o servidor baixa, confere o dono e
  // hospeda na área do Editar 3.0, como um upload.
  const loadedSourceRef = useRef(false)
  useEffect(() => {
    if (!initialSource || loadedSourceRef.current) return
    loadedSourceRef.current = true
    void prepareSource(initialSource, async () => ({ sourceUrl: initialSource }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSource])

  const handleSample = async (file: File) => {
    if (!IMAGE_MIME.includes(file.type)) { setError('A amostra deve ser JPG, PNG ou WebP.'); return }
    setUploadingSample(true); setError(null)
    try {
      // A amostra só precisa de cor e desenho: 2048 px e 7 MB bastam (área de 8 MB).
      const ready = await shrinkImageFile(file, { maxSide: 2048, maxBytes: 7 * 1024 * 1024 })
      const { url } = await uploadDirect(ready, 'render-material', {}, { confirm: true })
      if (url) { setSample({ url, name: file.name }); setPlan(null) }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao enviar a amostra.')
    } finally {
      setUploadingSample(false)
    }
  }

  // ── Conferir (grátis) ─────────────────────────────────────────────────────
  /** `fromClick`: veio de um clique agora — a marcação à mão não vale, só os cliques. */
  const handlePlan = async (fromClick?: { clicks: Click[] }) => {
    if (!baseUrl || !size || planning || instruction.trim().length < 3) return
    setError(null); setNotice(null); setPlanning(true)
    try {
      const res = await fetch('/api/edit3/plan', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inputUrl: baseUrl, instruction, sampleUrl: sample?.url ?? null,
          maskDataUrl: fromClick ? null : maskDataUrl(),
          clicks: fromClick?.clicks ?? clicks,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        if (data?.needsMark) setTool('brush')
        throw new Error(data?.error ?? 'Não consegui conferir o pedido.')
      }
      // Clicando, a ferramenta fica ligada: mais um clique soma outro objeto.
      setPlan(data as Plan); setDrawn(false); setTool(t => (t === 'click' ? 'click' : 'none'))
      if (data.maskUrl) await loadMask(data.maskUrl)
      else { maskRef.current = null; redraw() }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não consegui conferir o pedido.')
    } finally {
      setPlanning(false)
    }
  }

  // ── Editar (cobra) ────────────────────────────────────────────────────────
  const runEdit = async (attempt: 1 | 2) => {
    if (!plan || !baseUrl || editing) return
    if (credits < plan.nodes) { setError('Nodes insuficientes.'); return }
    setError(null); setNotice(null); setEditing(true); setShowOriginal(false)
    try {
      const res = await fetch('/api/edit3', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inputUrl: baseUrl, kind: plan.kind, instruction, maskUrl: plan.maskUrl,
          paintHex: plan.paintHex, sampleUrl: sample?.url ?? null, darker: plan.darker, attempt,
        }),
      })
      const data = await res.json().catch(() => null)
      if (typeof data?.totalBalance === 'number') setCredits(data.totalBalance)
      if (!res.ok || !Array.isArray(data?.outputs)) throw new Error(data?.error ?? 'Não conseguimos editar agora.')
      const fresh: Output[] = data.outputs.map((o: { url: string; jobId: string | null }) => ({ ...o, attempt }))
      setOutputs(prev => (attempt === 2 ? [...prev, ...fresh] : fresh))
      // Todo resultado entra em Versões na hora: clicar em outra versão (ou no
      // Original) não perde o que já foi pago, e dá para voltar a ele depois.
      const label = plan?.label ?? 'Edição'
      setVersions(prev => [
        ...prev,
        ...fresh
          .filter(o => !prev.some(v => v.url === o.url))
          .map((o, i) => ({ url: o.url, label: fresh.length > 1 ? `${label} · opção ${i + 1}` : attempt === 2 ? `${label} · nova tentativa` : label })),
      ])
      if (data.failed > 0) setNotice(`Uma das opções falhou; devolvemos ${data.refunded} nodes.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não conseguimos editar agora.')
    } finally {
      setEditing(false)
    }
  }

  const chooseResult = (o: Output) => {
    setBaseUrl(o.url)
    setOutputs([]); setInstruction(''); setSample(null); resetSelection()
  }

  const onInstruction = (v: string) => {
    setInstruction(v)
    if (plan) { setPlan(null); if (!drawn) { maskRef.current = null; redraw() } }
  }

  // ── Render ────────────────────────────────────────────────────────────────
  const hasResults = outputs.length > 0
  const busy = preparing || planning || editing
  const ctaLabel = editing ? 'Editando…' : planning ? 'Conferindo…' : plan ? 'Editar'
    : drawn ? 'Conferir com a minha marcação' : clicks.length ? 'Conferir com o clique' : 'Conferir'
  const versionLabel = (url: string) => { const i = versions.findIndex(v => v.url === url); return i === 0 ? 'Original' : versions[i]?.label ?? 'Versão' }
  const comparing = compare.length === 2 && !!size
  const closeCompare = () => { setCompare([]); setPicking(false) }
  const pickVersion = (url: string) => setCompare(prev => prev.includes(url) ? prev.filter(u => u !== url) : [...prev, url].slice(-2))
  const ctaDisabled = !baseUrl || !size || busy || uploadingSample || instruction.trim().length < 3

  return (
    <div style={S.page}>
      <header style={S.header}>
        <h1 style={S.title}>Editar</h1>
        <span style={S.muted}>3.0 · versão interna</span>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 10, alignItems: 'center' }}>
          {baseUrl && !busy && (
            <button type="button" className="spn-ghost" onClick={() => fileRef.current?.click()}>Trocar imagem</button>
          )}
          <Link href="/app/billing" className="spn-balance spn-glass spn-glass--raised" style={{ textDecoration: 'none' }}>
            <span className="spn-balance-dot" aria-hidden />
            <b>{credits}</b> nodes
          </Link>
        </span>
      </header>

      <div style={S.body}>
        <main style={S.main}>
          {comparing && size && (
            <section aria-label="Comparação" className="spn-glass" style={{ ...S.card, gap: 12 }}>
              <div style={S.row}>
                <b style={{ fontSize: 14 }}>Comparar</b>
                <span style={S.hint}>Arraste o divisor. Com o foco nele, as setas também andam.</span>
                <button type="button" className="spn-ghost" style={{ marginLeft: 'auto' }}
                  onClick={() => setCompare(([a, b]) => [b, a])}>Inverter lados</button>
                <button type="button" className="spn-ghost" onClick={closeCompare}>Fechar comparação</button>
              </div>
              <CompareSlider key={compare.join('|')} aspect={size.w / size.h}
                a={{ url: compare[0], label: versionLabel(compare[0]) }} b={{ url: compare[1], label: versionLabel(compare[1]) }} />
            </section>
          )}
          {comparing ? null : hasResults ? (
            <section aria-label="Resultados" style={{ display: 'grid', gap: 12 }}>
              <div style={S.row}>
                <b style={{ fontSize: 14 }}>“{instruction}”</b>
                <span style={S.muted}>{plan ? `${plan.nodes} nodes por tentativa` : ''}</span>
                <button type="button" className="spn-ghost" style={{ marginLeft: 'auto' }}
                  onPointerDown={() => setShowOriginal(true)} onPointerUp={() => setShowOriginal(false)} onPointerLeave={() => setShowOriginal(false)}>
                  Segure para ver o original
                </button>
              </div>
              <div style={S.grid}>
                {outputs.map((o, i) => (
                  <figure key={o.url} className="spn-glass" style={S.card}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={showOriginal ? baseUrl ?? o.url : o.url} alt={`Resultado ${i + 1}`}
                      style={outputs.length > 1 ? { ...S.cardImg, ...S.cardImgPair } : S.cardImg} />
                    <figcaption style={S.row}>
                      <b style={{ fontSize: 13 }}>{o.attempt === 2 ? 'Nova tentativa' : outputs.filter(x => x.attempt === 1).length > 1 ? `Opção ${i + 1}` : 'Resultado'}</b>
                      <button type="button" className="spn-ghost" onClick={() => downloadImage(o.url)}>Baixar</button>
                      {baseUrl && (
                        <button type="button" className="spn-ghost" onClick={() => { setPicking(false); setCompare([baseUrl, o.url]) }}>Comparar com a base</button>
                      )}
                      <button type="button" className="spn-cta" style={{ width: 'auto', marginLeft: 'auto' }} onClick={() => chooseResult(o)}>Usar esta</button>
                    </figcaption>
                  </figure>
                ))}
              </div>
              <div style={S.row}>
                <button type="button" className="spn-ghost" disabled={editing || !plan} onClick={() => runEdit(2)}>
                  {editing ? 'Tentando de novo…' : `Tentar de novo${plan?.nodes ? ` · ${plan.nodes} nodes` : ''}`}
                </button>
                <button type="button" className="spn-ghost" onClick={() => setOutputs([])}>Voltar ao pedido</button>
                <span style={S.hint}>Escolha uma para continuar editando a partir dela.</span>
              </div>
            </section>
          ) : (
            <div className="spn-glass" style={S.stage}>
              {baseUrl ? (
                <div style={S.frame}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img ref={imgRef} src={baseUrl} alt="Imagem a editar" style={S.img} onLoad={redraw}
                    crossOrigin={baseUrl.startsWith('blob:') ? undefined : 'anonymous'} />
                  <canvas ref={viewRef} aria-hidden="true"
                    style={{ ...S.overlay, cursor: tool === 'none' ? 'default' : 'crosshair', pointerEvents: tool === 'none' ? 'none' : 'auto' }}
                    onPointerDown={e => {
                      if (tool === 'click') { addClick(e); return }
                      // Pincel e borracha mandam na área: os pontos de clique saem.
                      if (clicks.length) setClicks([])
                      drawingRef.current = true; (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId); paintAt(e)
                    }}
                    onPointerMove={e => { if (drawingRef.current) paintAt(e) }}
                    onPointerUp={() => { if (!drawingRef.current) return; drawingRef.current = false; if (plan) setPlan(null) }} />
                  {(preparing || planning || editing) && (
                    <div style={S.busy} role="status">
                      {preparing ? 'Preparando a imagem…' : planning ? 'Lendo o pedido e achando a área…' : `Editando${plan && plan.options > 1 ? ' duas opções' : ''}…`}
                    </div>
                  )}
                  {size && !busy && (
                    <div className="spn-glass" style={S.tools} role="toolbar" aria-label="Marcar a área">
                      <button type="button" style={{ ...S.tool, ...(tool === 'click' ? S.toolOn : null) }} aria-pressed={tool === 'click'}
                        title="Clique no que você quer mudar. Mais de um? Clique em cada um."
                        onClick={() => setTool(t => (t === 'click' ? 'none' : 'click'))}>Clicar</button>
                      <button type="button" style={{ ...S.tool, ...(tool === 'brush' ? S.toolOn : null) }} aria-pressed={tool === 'brush'}
                        onClick={() => setTool(t => (t === 'brush' ? 'none' : 'brush'))}>Pincel</button>
                      <button type="button" style={{ ...S.tool, ...(tool === 'eraser' ? S.toolOn : null) }} aria-pressed={tool === 'eraser'}
                        onClick={() => setTool(t => (t === 'eraser' ? 'none' : 'eraser'))}>Borracha</button>
                      {(drawn || plan?.maskUrl || clicks.length > 0) && (
                        <button type="button" style={S.tool} onClick={resetSelection}>Limpar</button>
                      )}
                    </div>
                  )}
                  {plan && !busy && (
                    <div className="spn-glass" role="status" style={S.reading}>
                      <span aria-hidden="true" style={S.dot} />
                      <span style={{ fontSize: 14 }}>
                        {plan.resumo}
                        {(plan.areas ?? 1) > 1 && <span style={{ display: 'block', fontSize: 12.5, opacity: 0.75 }}>{plan.areas} áreas separadas: edito uma de cada vez e devolvo 1 resultado.</span>}
                      </span>
                      <button type="button" className="spn-ghost" onClick={() => {
                        resetSelection(); setTool('click')
                        setNotice('Clique no que você quer mudar. Mais de um? Clique em cada um. Ou use o pincel.')
                      }}>Não é isso</button>
                    </div>
                  )}
                </div>
              ) : (
                <button type="button" style={S.drop} onClick={() => fileRef.current?.click()}>
                  <b>Envie a imagem que você quer editar</b>
                  <span>Um render, uma foto ou um print. JPG, PNG ou WebP.</span>
                </button>
              )}
            </div>
          )}

          {!hasResults && !comparing && (
            <form className="spn-glass" style={S.composer} aria-label="Pedido de edição" onSubmit={e => { e.preventDefault(); if (plan) runEdit(1); else handlePlan() }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {SHORTCUTS.map(s => (
                  <button key={s} type="button" className="spn-pill" onClick={() => onInstruction(s)}>{s.replace(/ $/, '')}</button>
                ))}
              </div>
              {sample && (
                <div style={S.sample}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={sample.url} alt="Amostra anexada" style={S.sampleImg} />
                  <span style={{ display: 'grid', gap: 2 }}>
                    <span style={{ fontSize: 13 }}>{sample.name}</span>
                    <span style={S.hint}>entra igual: cor, desenho e textura</span>
                  </span>
                  <button type="button" className="spn-ghost" aria-label="Tirar a amostra" onClick={() => { setSample(null); setPlan(null) }}>×</button>
                </div>
              )}
              <label htmlFor="edit3-pedido" style={S.srOnly}>O que você quer mudar?</label>
              <textarea id="edit3-pedido" className="spn-textarea" rows={2} maxLength={500} value={instruction}
                placeholder="Diga o que mudar. Ex.: tira o quadro da parede" disabled={busy}
                onChange={e => onInstruction(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!ctaDisabled) { if (plan) runEdit(1); else handlePlan() } } }} />
              {error && <div className="spn-error" role="alert">{error}</div>}
              {notice && <div className="spn-hint" role="status">{notice}</div>}
              <div style={S.row}>
                <button type="button" className="spn-ghost" disabled={busy || uploadingSample} onClick={() => sampleRef.current?.click()}>
                  {uploadingSample ? 'Enviando amostra…' : 'Anexar amostra'}
                </button>
                <span style={S.hint}>
                  {plan
                    ? (plan.nodes ? 'Área errada? Clique no objeto certo ou use o pincel. Nada é cobrado até você editar.' : 'Esta edição é grátis.')
                    : 'O preço aparece quando a IA entende o pedido.'}
                </span>
                <button type="submit" className="spn-cta" style={{ width: 'auto', marginLeft: 'auto' }} disabled={ctaDisabled}>
                  {ctaLabel}{plan && !editing ? ` · ${plan.nodes ? `${plan.nodes} nodes` : 'grátis'}` : ''}
                </button>
              </div>
            </form>
          )}
          {hasResults && error && <div className="spn-error" role="alert">{error}</div>}
        </main>

        <aside className="spn-glass" aria-label="Versões desta imagem" style={S.aside}>
          <div style={S.row}>
            <h2 style={S.asideTitle}>Versões desta imagem</h2>
            {versions.length >= 2 && (
              <button type="button" className="spn-ghost" style={{ marginLeft: 'auto' }} aria-pressed={picking}
                onClick={() => { if (picking) closeCompare(); else { setPicking(true); setCompare([]) } }}>
                {picking ? 'Cancelar' : 'Comparar'}
              </button>
            )}
          </div>
          {versions.length === 0 && <p style={S.hint}>Cada resultado entra aqui. Clique em um para continuar editando a partir dele.</p>}
          {picking && <p style={S.hint}>{compare.length < 2 ? `Escolha ${2 - compare.length === 2 ? 'duas versões' : 'mais uma versão'} para comparar.` : 'Clique em outra versão para trocar a comparação.'}</p>}
          {versions.map((v, i) => {
            const pick = compare.indexOf(v.url)
            return (
              <button key={v.url} type="button" aria-pressed={picking ? pick >= 0 : undefined}
                style={{ ...S.version, ...(picking ? (pick >= 0 ? S.versionOn : null) : v.url === baseUrl ? S.versionOn : null) }}
                disabled={busy}
                onClick={() => { if (picking) pickVersion(v.url); else { closeCompare(); setBaseUrl(v.url); setOutputs([]); resetSelection() } }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={v.url} alt="" style={S.versionImg} />
                <span style={{ display: 'grid', gap: 2, textAlign: 'left' }}>
                  <span style={{ fontSize: 13 }}>{i === 0 ? 'Original' : v.label}</span>
                  <span style={S.hint}>
                    {picking ? (pick === 0 ? 'lado esquerdo' : pick === 1 ? 'lado direito' : 'escolher') : v.url === baseUrl ? 'base atual' : 'editar a partir desta'}
                  </span>
                </span>
              </button>
            )
          })}
        </aside>
      </div>

      <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }}
        onChange={e => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = '' }} />
      <input ref={sampleRef} type="file" accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }}
        onChange={e => { const f = e.target.files?.[0]; if (f) handleSample(f); e.target.value = '' }} />
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  page: { display: 'flex', flexDirection: 'column', gap: 14, padding: '18px 24px 24px', minHeight: '100%', boxSizing: 'border-box' },
  header: { display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' },
  title: { margin: 0, fontSize: 20, fontWeight: 600, letterSpacing: '-0.01em' },
  muted: { fontSize: 13, color: 'var(--color-text-tertiary)' },
  hint: { fontSize: 12.5, color: 'var(--color-text-tertiary)' },
  body: { display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-start' },
  main: { flex: '999 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 },
  stage: { position: 'relative', borderRadius: 'var(--r-card)', padding: 10, minHeight: 420, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  frame: { position: 'relative', display: 'inline-block', maxWidth: '100%' },
  img: { display: 'block', maxWidth: '100%', maxHeight: '62vh', borderRadius: 12 },
  overlay: { position: 'absolute', inset: 0, width: '100%', height: '100%', borderRadius: 12, touchAction: 'none' },
  busy: { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.45)', color: '#fff', fontSize: 13, borderRadius: 12 },
  tools: { position: 'absolute', left: 12, top: 12, display: 'flex', gap: 4, padding: 4, borderRadius: 14 },
  tool: { minHeight: 40, padding: '0 12px', borderRadius: 10, border: 0, background: 'transparent', color: 'var(--color-text-secondary)', fontFamily: 'inherit', fontSize: 13, cursor: 'pointer' },
  toolOn: { background: 'rgba(255,255,255,0.14)', color: 'var(--color-text-primary)' },
  reading: { position: 'absolute', left: '50%', bottom: 16, transform: 'translateX(-50%)', display: 'flex', alignItems: 'center', gap: 12, padding: '8px 8px 8px 14px', borderRadius: 14, maxWidth: 'calc(100% - 40px)', flexWrap: 'wrap' },
  dot: { width: 10, height: 10, borderRadius: 3, background: '#9CC3FF', boxShadow: '0 0 0 3px rgba(156,195,255,.25)', flexShrink: 0 },
  drop: { width: '100%', minHeight: 380, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, border: '1px dashed var(--glass-line-strong)', borderRadius: 12, background: 'transparent', color: 'var(--color-text-secondary)', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13 },
  composer: { borderRadius: 'var(--r-card)', padding: 14, display: 'flex', flexDirection: 'column', gap: 12 },
  row: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  sample: { display: 'flex', alignItems: 'center', gap: 10, padding: 6, borderRadius: 12, background: 'rgba(255,255,255,0.07)', alignSelf: 'flex-start' },
  sampleImg: { width: 44, height: 44, objectFit: 'cover', borderRadius: 8 },
  srOnly: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 14 },
  card: { margin: 0, borderRadius: 'var(--r-card)', padding: 10, display: 'flex', flexDirection: 'column', gap: 10 },
  // Mesmo teto de altura do palco: sem ele, um resultado sozinho ocupava a
  // largura toda e passava da tela. contain mantém a proporção dentro do teto.
  cardImg: { width: '100%', height: 'auto', maxHeight: '62vh', objectFit: 'contain', borderRadius: 12, display: 'block' },
  cardImgPair: { maxHeight: '46vh' },
  aside: { flex: '1 1 220px', maxWidth: 300, borderRadius: 'var(--r-card)', padding: 14, display: 'flex', flexDirection: 'column', gap: 10 },
  asideTitle: { margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)' },
  version: { display: 'flex', gap: 10, alignItems: 'center', padding: 8, borderRadius: 12, border: '0.5px solid var(--glass-line)', background: 'transparent', color: 'inherit', cursor: 'pointer', fontFamily: 'inherit' },
  versionOn: { background: 'rgba(255,255,255,0.08)', borderColor: 'var(--glass-line-strong)' },
  versionImg: { width: 72, height: 44, objectFit: 'cover', borderRadius: 8 },
}
