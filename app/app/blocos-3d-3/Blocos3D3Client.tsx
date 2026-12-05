'use client'

// Blocos 3D 3.0 — da foto ao bloco que entra no SketchUp, no Archicad e no
// Revit. No molde do Renderizar e do Ampliar 3.0 (painel + palco):
//   • fotos: a frente basta; esquerda, trás e direita melhoram as costas e os
//     lados. Uma foto ou quatro custam o mesmo
//   • a foto da frente é lida na hora (grátis): nome, categoria BIM e medidas
//     prováveis. O usuário corrige antes de pagar; medida digitada manda
//   • pronto: visualizador com Frente, Planta e Lateral de verdade (ortográficas),
//     medidas ajustáveis sem nova geração, e um download por programa,
//     montado no navegador (lib/blocos3d3/client)
//   • a tela nunca cita o motor nem o custo em dólar

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import InsufficientNodesCta from '@/components/app/InsufficientNodesCta'
import { Segmented } from '@/components/app/glass'
import { uploadDirect } from '@/lib/storage/direct-upload-client'
import { errMsg, jsonOrNull } from '@/lib/http/fetch-json'
import { CATEGORIES, predefinedFor, type BlockCategory } from '@/lib/blocos3d3/categories'
import {
  BLOCOS3D3_LIMITS, VIEW_LABEL, VIEW_SLOTS, normalizeBlockInfo,
  type BlockInfo, type BlockReading, type Blocos3D3JobView, type DimsCm, type ViewSlot,
} from '@/lib/blocos3d3/shared'
import type { BlockMesh } from '@/lib/blocos3d3/mesh/types'
import type { PackageKind } from '@/lib/blocos3d3/export/package'
import type { BlockView } from './BlockViewer'

const BlockViewer = dynamic(() => import('./BlockViewer'), { ssr: false })

const IMAGE_MIME = ['image/jpeg', 'image/png', 'image/webp']
const POLL_MS = 4000

const PHASE_LABEL: Record<NonNullable<Blocos3D3JobView['phase']>, string> = {
  fila: 'Na fila',
  gerando: 'Gerando a geometria e as texturas',
  finalizando: 'Montando o bloco para SketchUp e BIM',
}

const DIMS_SOURCE_LABEL: Record<NonNullable<Blocos3D3JobView['result']>['dimsSource'], string> = {
  usuario: 'medidas informadas',
  motor: 'medidas lidas pelo modelo',
  estimativa: 'medidas estimadas pela foto',
  nenhuma: 'sem medida de referência',
}

const DOWNLOADS: { kind: PackageKind; title: string; sub: (info: BlockInfo, ifc: string) => string }[] = [
  { kind: 'sketchup', title: 'SketchUp', sub: () => 'COLLADA para qualquer versão + GLB com PBR (2025 ou mais novo)' },
  { kind: 'bim', title: 'Archicad e Revit', sub: () => 'OBJ com texturas (objeto GDL, família) + IFC 4' },
  { kind: 'ifc', title: 'IFC 4', sub: (_i, ifc) => ifc },
  { kind: 'dxf', title: 'Símbolo 2D', sub: () => 'DXF com planta, frente e lateral, em metros' },
  { kind: 'render', title: 'Render', sub: () => 'GLB com mais detalhe: Twinmotion, D5, Enscape, Lumion' },
  { kind: 'tudo', title: 'Tudo', sub: () => 'Um .zip com todos os formatos e o passo a passo' },
]

const CATEGORY_ORDER = Object.keys(CATEGORIES) as BlockCategory[]

interface Slot {
  preview: string
  key: string | null
  uploading: boolean
  small: boolean
}

type DimsText = { width: string; depth: string; height: string }
const EMPTY_DIMS: DimsText = { width: '', depth: '', height: '' }

const cm = (m: number) => Math.round(m * 1000) / 10
const fmt = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })
const parseCm = (s: string): number | undefined => {
  const n = Number(s.replace(',', '.'))
  return Number.isFinite(n) && n >= BLOCOS3D3_LIMITS.minDimCm && n <= BLOCOS3D3_LIMITS.maxDimCm ? n : undefined
}
const dimsFromText = (d: DimsText): DimsCm | null => {
  const out: DimsCm = {}
  const w = parseCm(d.width), p = parseCm(d.depth), h = parseCm(d.height)
  if (w) out.width = w
  if (p) out.depth = p
  if (h) out.height = h
  return Object.keys(out).length ? out : null
}
const thousands = (n: number) => n >= 1000 ? `${fmt(Math.round(n / 100) / 10)} mil` : String(n)
const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export default function Blocos3D3Client({ initialCredits, nodes, initialJobId }: {
  initialCredits: number
  nodes: number
  initialJobId?: string
}) {
  const [credits, setCredits] = useState(initialCredits)
  const [error, setError] = useState<string | null>(null)

  // ── Montagem: fotos e ficha ───────────────────────────────────────────────
  const fileRef = useRef<HTMLInputElement>(null)
  const pickSlotRef = useRef<ViewSlot>('front')
  const [slots, setSlots] = useState<Partial<Record<ViewSlot, Slot>>>({})
  const [dragging, setDragging] = useState(false)
  const [reading, setReading] = useState<BlockReading | null>(null)
  const [readingBusy, setReadingBusy] = useState(false)
  const [info, setInfo] = useState<BlockInfo | null>(null)
  const [dimsText, setDimsText] = useState<DimsText>(EMPTY_DIMS)
  const [submitting, setSubmitting] = useState(false)

  // ── Job ───────────────────────────────────────────────────────────────────
  const [job, setJob] = useState<Blocos3D3JobView | null>(null)
  const [now, setNow] = useState(() => Date.now())
  // Job em foco: o acompanhamento (efeito abaixo) e o ?job= da URL seguem este id.
  const [activeJobId, setActiveJobId] = useState<string | null>(initialJobId ?? null)
  const [recentTick, setRecentTick] = useState(0)

  // ── Resultado ─────────────────────────────────────────────────────────────
  const [liteGlb, setLiteGlb] = useState<Uint8Array | null>(null)
  const liteMeshRef = useRef<BlockMesh | null>(null)
  const detailGlbRef = useRef<Uint8Array | null>(null)
  const [view, setView] = useState<BlockView>('3d')
  const [showBox, setShowBox] = useState(true)
  const [turns, setTurns] = useState(0)
  const [adjust, setAdjust] = useState<DimsText>(EMPTY_DIMS)
  const [resultInfo, setResultInfo] = useState<BlockInfo | null>(null)
  const [busyKind, setBusyKind] = useState<PackageKind | null>(null)
  const [recent, setRecent] = useState<Blocos3D3JobView[]>([])

  const working = job?.status === 'processing'
  const done = job?.status === 'completed' && !!job.result

  useEffect(() => {
    if (!working) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [working])

  // ── Blocos recentes ─────────────────────────────────────────────────────────
  useEffect(() => {
    let alive = true
    fetch('/api/blocos3d3')
      .then(jsonOrNull)
      .then(data => { if (alive && Array.isArray(data?.jobs)) setRecent(data.jobs as Blocos3D3JobView[]) })
      .catch(() => { /* lista é acessória */ })
    return () => { alive = false }
  }, [recentTick])

  // ── Acompanhamento do job em foco ───────────────────────────────────────────
  // Poll sequencial (o próximo só depois da resposta). Pronto: baixa o GLB leve
  // uma vez; a mesma malha serve ao visualizador e a todos os downloads.
  useEffect(() => {
    if (!activeJobId) return
    const id = activeJobId
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let watched = false

    async function openResult(j: Blocos3D3JobView) {
      if (!j.result) return
      try {
        const res = await fetch(j.result.liteUrl)
        if (!res.ok) throw new Error(String(res.status))
        const bytes = new Uint8Array(await res.arrayBuffer())
        const { loadBlockMesh } = await import('@/lib/blocos3d3/client')
        const mesh = loadBlockMesh(bytes)
        if (!alive) return
        liteMeshRef.current = mesh
        detailGlbRef.current = null
        const d = j.result.dims
        setAdjust({ width: fmt(cm(d.width)), depth: fmt(cm(d.depth)), height: fmt(cm(d.height)) })
        setView('3d')
        setTurns(0)
        setLiteGlb(bytes)
      } catch (e) {
        console.error('[blocos3d3] GLB não carregou:', e)
        if (alive) setError('Não deu para abrir o bloco. Recarregue a página.')
      }
    }

    async function tick() {
      try {
        const res = await fetch(`/api/blocos3d3/${id}`)
        const data = await jsonOrNull(res)
        if (!alive) return
        if (!res.ok || !data?.job) {
          if (res.status === 404) { setError('Bloco não encontrado no Blocos 3D 3.0.'); setJob(null); return }
          timer = setTimeout(() => void tick(), POLL_MS * 2)
          return
        }
        const j = data.job as Blocos3D3JobView
        setJob(j)
        if (j.status === 'processing') {
          watched = true
          timer = setTimeout(() => void tick(), POLL_MS)
          return
        }
        if (j.status === 'completed') {
          setResultInfo(j.info)
          await openResult(j)
        } else {
          setError(`${j.errorMessage ?? 'A geração falhou'}. Os ${j.nodesCost} nodes voltaram para o seu saldo.`)
          // Só devolve no saldo da tela a falha que aconteceu enquanto olhávamos.
          if (watched) setCredits(c => c + j.nodesCost)
        }
        if (alive) setRecentTick(t => t + 1)
      } catch {
        if (alive) timer = setTimeout(() => void tick(), POLL_MS * 2)
      }
    }

    void tick()
    return () => { alive = false; if (timer) clearTimeout(timer) }
  }, [activeJobId])

  const openJob = (id: string, seed: Blocos3D3JobView | null = null) => {
    setError(null); setLiteGlb(null); setResultInfo(null)
    liteMeshRef.current = null; detailGlbRef.current = null
    setJob(seed)
    const url = new URL(window.location.href)
    url.searchParams.set('job', id)
    window.history.replaceState(null, '', url.toString())
    setActiveJobId(id)
  }

  // ── Fotos ─────────────────────────────────────────────────────────────────
  const readFront = async (key: string) => {
    setReadingBusy(true)
    try {
      const res = await fetch('/api/blocos3d3/read', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }),
      })
      const data = await jsonOrNull(res)
      if (!res.ok || !data?.reading) { setError(errMsg(data, 'Não deu para ler a foto.')); return }
      const r = data.reading as BlockReading
      setReading(r)
      setInfo(r.info)
    } catch {
      setInfo(normalizeBlockInfo({}))
    } finally {
      setReadingBusy(false)
    }
  }

  const loadFile = (slot: ViewSlot, f: File) => {
    if (!IMAGE_MIME.includes(f.type)) { setError('Envie JPG, PNG ou WebP.'); return }
    if (f.size > BLOCOS3D3_LIMITS.maxSourceBytes) {
      setError(`Foto muito grande. Máximo ${Math.round(BLOCOS3D3_LIMITS.maxSourceBytes / (1024 * 1024))} MB.`)
      return
    }
    setError(null)
    const preview = URL.createObjectURL(f)
    setSlots(s => {
      if (s[slot]) URL.revokeObjectURL(s[slot]!.preview)
      return { ...s, [slot]: { preview, key: null, uploading: true, small: false } }
    })
    const img = new Image()
    img.onload = () => {
      const small = Math.min(img.naturalWidth, img.naturalHeight) < BLOCOS3D3_LIMITS.minSourceSide
      setSlots(s => s[slot]?.preview === preview ? { ...s, [slot]: { ...s[slot]!, small } } : s)
    }
    img.src = preview
    if (slot === 'front') { setReading(null); setInfo(null); setDimsText(EMPTY_DIMS) }
    void (async () => {
      try {
        const { key } = await uploadDirect(f, 'blocos3d-source', {}, { confirm: false })
        setSlots(s => s[slot]?.preview === preview ? { ...s, [slot]: { ...s[slot]!, key, uploading: false } } : s)
        if (slot === 'front') await readFront(key)
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Falha ao enviar a foto.')
        setSlots(s => {
          if (s[slot]?.preview !== preview) return s
          const next = { ...s }
          delete next[slot]
          return next
        })
      }
    })()
  }

  const removeSlot = (slot: ViewSlot) => {
    setSlots(s => {
      const next = { ...s }
      // Tirar uma vista solta as seguintes: o motor lê na ordem.
      const from = VIEW_SLOTS.indexOf(slot)
      for (const v of VIEW_SLOTS.slice(from)) {
        if (next[v]) URL.revokeObjectURL(next[v]!.preview)
        delete next[v]
      }
      return next
    })
    if (slot === 'front') { setReading(null); setInfo(null); setDimsText(EMPTY_DIMS) }
  }

  const pick = (slot: ViewSlot) => { pickSlotRef.current = slot; fileRef.current?.click() }

  // Colar (Ctrl+V / ⌘V) preenche a próxima vista vazia.
  const nextEmpty = VIEW_SLOTS.find(v => !slots[v]) ?? null
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (working || submitting || done || !nextEmpty) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      const item = Array.from(e.clipboardData?.items ?? []).find(i => i.kind === 'file' && i.type.startsWith('image/'))
      const f = item?.getAsFile()
      if (!f) return
      e.preventDefault()
      loadFile(nextEmpty, f)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  })

  const dropHandlers = {
    onDragOver: (e: React.DragEvent) => {
      if (working || done || !nextEmpty || !e.dataTransfer.types.includes('Files')) return
      e.preventDefault(); setDragging(true)
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault(); setDragging(false)
      if (working || done || !nextEmpty) return
      const files = Array.from(e.dataTransfer.files).filter(f => IMAGE_MIME.includes(f.type))
      const empty = VIEW_SLOTS.filter(v => !slots[v])
      files.slice(0, empty.length).forEach((f, i) => loadFile(empty[i], f))
    },
  }

  // ── Gerar ─────────────────────────────────────────────────────────────────
  const uploading = VIEW_SLOTS.some(v => slots[v]?.uploading)
  const ready = !!slots.front?.key && !uploading && !readingBusy && !!info
  const canSubmit = ready && credits >= nodes && !submitting && !working
  const noNodes = ready && credits < nodes && !submitting && !working

  const handleSubmit = async () => {
    if (!canSubmit || !info) return
    setSubmitting(true); setError(null)
    try {
      const sourceKeys: Partial<Record<ViewSlot, string>> = {}
      for (const v of VIEW_SLOTS) if (slots[v]?.key) sourceKeys[v] = slots[v]!.key!
      const res = await fetch('/api/blocos3d3', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceKeys, info, dimsCm: dimsFromText(dimsText) }),
      })
      const data = await jsonOrNull(res)
      if (!res.ok || typeof data?.jobId !== 'string') {
        setError(errMsg(data, 'Não deu para iniciar a geração.'))
        return
      }
      setCredits(typeof data.credits === 'number' ? data.credits : c => c - nodes)
      openJob(data.jobId, {
        id: data.jobId, status: 'processing', phase: 'fila', createdAt: new Date().toISOString(), completedAt: null,
        errorMessage: null, nodesCost: nodes, sourceUrl: slots.front?.preview ?? null, previewUrl: null,
        imageCount: Object.keys(sourceKeys).length, info, dimsCm: dimsFromText(dimsText), result: null,
      })
    } catch {
      setError('Falha de conexão. Nenhum node foi cobrado.')
    } finally {
      setSubmitting(false)
    }
  }

  const resetAll = () => {
    setActiveJobId(null)
    for (const v of VIEW_SLOTS) if (slots[v]) URL.revokeObjectURL(slots[v]!.preview)
    setSlots({}); setReading(null); setInfo(null); setDimsText(EMPTY_DIMS)
    setJob(null); setLiteGlb(null); liteMeshRef.current = null; detailGlbRef.current = null
    setResultInfo(null); setError(null)
    const url = new URL(window.location.href)
    url.searchParams.delete('job')
    window.history.replaceState(null, '', url.toString())
  }

  // ── Downloads ─────────────────────────────────────────────────────────────
  const result = job?.result ?? null
  // Medidas do bloco já com a frente escolhida (quarto de volta ímpar troca
  // largura e profundidade).
  const baseDims = result
    ? (turns % 2 ? { width: result.dims.depth, depth: result.dims.width, height: result.dims.height } : result.dims)
    : null
  const target = (() => {
    if (!baseDims) return null
    const t = dimsFromText(adjust)
    if (!t) return null
    const want = { width: (t.width ?? cm(baseDims.width)) / 100, depth: (t.depth ?? cm(baseDims.depth)) / 100, height: (t.height ?? cm(baseDims.height)) / 100 }
    const same = Math.abs(want.width - baseDims.width) < 0.0005 && Math.abs(want.depth - baseDims.depth) < 0.0005 && Math.abs(want.height - baseDims.height) < 0.0005
    return same ? null : want
  })()
  const viewerScale = baseDims && target
    ? { width: target.width / baseDims.width, depth: target.depth / baseDims.depth, height: target.height / baseDims.height }
    : undefined
  const shownDims = target ?? baseDims

  const turnFront = () => {
    setTurns(t => (t + 1) % 4)
    setAdjust(a => ({ ...a, width: a.depth, depth: a.width }))
  }

  const handleDownload = async (kind: PackageKind) => {
    if (!result || !liteGlb || !liteMeshRef.current || !resultInfo || busyKind) return
    setBusyKind(kind); setError(null)
    try {
      const client = await import('@/lib/blocos3d3/client')
      let detail: Uint8Array | null = null
      if (kind === 'render' || kind === 'tudo') {
        if (!detailGlbRef.current && result.detailUrl) {
          const res = await fetch(result.detailUrl)
          if (res.ok) detailGlbRef.current = new Uint8Array(await res.arrayBuffer())
        }
        detail = detailGlbRef.current
      }
      const pkg = await client.makePackage({
        kind, liteMesh: liteMeshRef.current, liteGlb, detailGlb: detail, info: resultInfo, turns, target,
      })
      client.saveFile(pkg)
    } catch (e) {
      console.error('[blocos3d3] download falhou:', e)
      setError('Não deu para montar este arquivo. Tente de novo.')
    } finally {
      setBusyKind(null)
    }
  }

  const ifcText = useMemo(() => {
    const i = resultInfo ?? info
    if (!i) return ''
    const cls = CATEGORIES[i.category].ifcClass
    return i.predefined && i.predefined !== 'NOTDEFINED' ? `${cls} · ${i.predefined}` : cls
  }, [resultInfo, info])

  // ── Render ────────────────────────────────────────────────────────────────
  const elapsed = job && working ? now - Date.parse(job.createdAt) : 0
  const front = slots.front
  const stageImage = front?.preview ?? job?.sourceUrl ?? null
  const est = info?.estimateCm ?? null

  return (
    <div className={`spn-tool spn-render-workspace${done ? ' spn-render-workspace--result' : ''}`}>
      <div className="spn-tool-panel spn-glass">
        <div className="spn-render-controls">
          <div className="spn-tool-panel-body" style={S.panelBody}>
            <div style={S.topbar}>
              <span style={S.pageTitle}>BLOCOS 3D 3.0</span>
              <Link href="/app/billing" className="spn-balance spn-glass spn-glass--raised" style={{ textDecoration: 'none' }}>
                <span className="spn-balance-dot" aria-hidden />
                <b>{credits}</b> nodes
              </Link>
            </div>
            <Link href="/app/blocos-3d?classico=1" className="spn-pill" style={S.switchPill}>
              Blocos 3D clássico →
            </Link>

            {done && resultInfo ? (
              <>
                <div className="spn-field">
                  <span className="spn-field-label">Nome do bloco</span>
                  <input className="spn-input" value={resultInfo.name} maxLength={80}
                    onChange={e => setResultInfo({ ...resultInfo, name: e.target.value })} />
                </div>
                <div className="spn-field">
                  <span className="spn-field-label">Categoria</span>
                  <select className="spn-input" value={resultInfo.category}
                    onChange={e => {
                      const category = e.target.value as BlockCategory
                      setResultInfo({ ...resultInfo, category, predefined: predefinedFor(category) })
                    }}>
                    {CATEGORY_ORDER.map(c => <option key={c} value={c}>{CATEGORIES[c].label}</option>)}
                  </select>
                  <span className="spn-hint" style={{ marginTop: 6 }}>{ifcText} · camada {CATEGORIES[resultInfo.category].layer}</span>
                </div>
                <div className="spn-field">
                  <span className="spn-field-label">Medidas (cm)</span>
                  <DimsInputs value={adjust} onChange={setAdjust} />
                  <span className="spn-hint" style={{ marginTop: 6 }}>
                    Ajuste e baixe de novo: o bloco é reescalado aqui, sem nova geração.
                  </span>
                </div>
                <div className="spn-field">
                  <span className="spn-field-label">Baixar</span>
                  <div style={S.downloads}>
                    {DOWNLOADS.map(d => (
                      <button key={d.kind} type="button" className="spn-glass spn-glass--raised" style={S.dlRow}
                        onClick={() => void handleDownload(d.kind)} disabled={!!busyKind || !liteGlb}>
                        <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                          <span style={S.dlTitle}>{d.title}</span>
                          <span style={S.dlSub}>{d.sub(resultInfo, ifcText)}</span>
                        </span>
                        <span style={S.dlIcon} aria-hidden>{busyKind === d.kind ? '…' : '↓'}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="spn-field">
                  <span className="spn-field-label">Fotos</span>
                  <div style={S.slots}>
                    {VIEW_SLOTS.map((v, i) => {
                      const s = slots[v]
                      const enabled = i === 0 || !!slots[VIEW_SLOTS[i - 1]]
                      return (
                        <div key={v} style={S.slotWrap}>
                          <button type="button" style={{ ...S.slot, ...(s ? null : S.slotEmpty), ...(enabled ? null : S.slotOff) }}
                            onClick={() => enabled && !working && pick(v)} disabled={!enabled || working || submitting}
                            title={enabled ? `Foto: ${VIEW_LABEL[v].toLowerCase()}` : 'Preencha a vista anterior primeiro'}>
                            {s ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={s.preview} alt={VIEW_LABEL[v]} style={S.slotImg} />
                            ) : <span style={{ fontSize: 18, lineHeight: 1 }}>+</span>}
                            {s?.uploading && <span style={S.slotBusy}>…</span>}
                          </button>
                          <span style={S.slotLabel}>
                            {VIEW_LABEL[v]}
                            {s && !working && (
                              <button type="button" style={S.slotX} onClick={() => removeSlot(v)} aria-label={`Tirar ${VIEW_LABEL[v]}`}>×</button>
                            )}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                  <span className="spn-hint" style={{ marginTop: 6 }}>
                    A frente basta. Mais ângulos melhoram as costas e os lados, pelo mesmo preço.
                    {VIEW_SLOTS.some(v => slots[v]?.small) && ' Foto com menos de 512 px sai com menos detalhe.'}
                  </span>
                </div>

                {readingBusy && <p className="spn-hint">Lendo a foto…</p>}

                {info && (
                  <>
                    {reading?.warning && (
                      <div className="spn-glass spn-glass--raised" style={S.warning} role="note">{reading.warning}</div>
                    )}
                    <div className="spn-field">
                      <span className="spn-field-label">Nome do bloco</span>
                      <input className="spn-input" value={info.name} maxLength={80} disabled={working}
                        onChange={e => setInfo({ ...info, name: e.target.value })} />
                    </div>
                    <div className="spn-field">
                      <span className="spn-field-label">Categoria</span>
                      <select className="spn-input" value={info.category} disabled={working}
                        onChange={e => {
                          const category = e.target.value as BlockCategory
                          setInfo({ ...info, category, predefined: predefinedFor(category) })
                        }}>
                        {CATEGORY_ORDER.map(c => <option key={c} value={c}>{CATEGORIES[c].label}</option>)}
                      </select>
                      <span className="spn-hint" style={{ marginTop: 6 }}>{ifcText} · camada {CATEGORIES[info.category].layer}</span>
                    </div>
                    <div className="spn-field">
                      <span className="spn-field-label">Medidas reais (cm)</span>
                      <DimsInputs value={dimsText} onChange={setDimsText} disabled={working}
                        placeholder={{
                          width: est?.width ? `≈ ${fmt(est.width)}` : 'largura',
                          depth: est?.depth ? `≈ ${fmt(est.depth)}` : 'profund.',
                          height: est?.height ? `≈ ${fmt(est.height)}` : 'altura',
                        }} />
                      <span className="spn-hint" style={{ marginTop: 6 }}>
                        Com as medidas do catálogo, o bloco sai na escala exata. Em branco, usamos a medida
                        que o modelo calcula.
                      </span>
                    </div>
                  </>
                )}

                {working && (
                  <p className="spn-hint">Pode sair desta tela: o bloco continua sendo feito e aparece no Histórico.</p>
                )}
              </>
            )}
          </div>
        </div>

        <div className="spn-dock spn-glass spn-glass--chrome">
          {error && <div className="spn-error" role="alert" style={{ marginBottom: 10 }}>{error}</div>}
          {done ? (
            <div className="spn-cost">
              <div className="spn-cost-figures">
                <div className="spn-cost-main">Bloco pronto</div>
                <div className="spn-cost-sub">
                  {shownDims ? `${fmt(cm(shownDims.width))} × ${fmt(cm(shownDims.depth))} × ${fmt(cm(shownDims.height))} cm` : ''}
                </div>
              </div>
              <button type="button" className="spn-cta" onClick={resetAll}>Novo bloco</button>
            </div>
          ) : noNodes ? (
            <InsufficientNodesCta needed={nodes} available={credits} />
          ) : (
            <div className="spn-cost">
              <div className="spn-cost-figures">
                <div className="spn-cost-main">{nodes} nodes</div>
                <div className="spn-cost-sub">
                  {working ? `${PHASE_LABEL[job!.phase ?? 'fila']} · ${mmss(elapsed)}`
                    : front ? `Saldo: ${credits} nodes` : 'envie a foto da frente para começar'}
                </div>
              </div>
              <button type="button" className="spn-cta" onClick={handleSubmit} disabled={!canSubmit}>
                {submitting ? 'Enviando…' : working ? `Gerando · ${mmss(elapsed)}` : 'Gerar bloco'}
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="spn-glass spn-render-stage" style={{ ...S.stage, ...(dragging ? S.stageOn : null) }} {...dropHandlers}>
        <div style={S.stageBody}>
          <div style={S.topbar}>
            <span style={S.pageTitle}>{done ? 'BLOCO' : working ? 'GERANDO' : 'FOTO'}</span>
            <span style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
              {done && (
                <>
                  <button type="button" style={S.linkBtn} onClick={turnFront}
                    title="Se a vista Frente não mostra a frente do objeto, gire até mostrar. Vale para todos os arquivos.">
                    girar a frente ↻
                  </button>
                  <label style={S.toggle}>
                    <input type="checkbox" checked={showBox} onChange={e => setShowBox(e.target.checked)} />
                    caixa de medidas
                  </label>
                </>
              )}
              {(done || (job && job.status === 'failed')) && (
                <button type="button" style={S.linkBtn} onClick={resetAll}>novo bloco</button>
              )}
            </span>
          </div>

          {done && liteGlb && result ? (
            <>
              <Segmented
                label="Vista"
                value={view}
                onChange={v => setView(v)}
                items={[
                  { value: '3d', label: '3D' },
                  { value: 'frente', label: 'Frente' },
                  { value: 'planta', label: 'Planta' },
                  { value: 'lateral', label: 'Lateral' },
                ]}
              />
              <div style={S.viewer}>
                <BlockViewer glb={liteGlb} scale={viewerScale} turns={turns} view={view} showBox={showBox} />
              </div>
              <div style={S.metaRow}>
                <span className="spn-hint" style={{ marginTop: 0 }}>
                  {shownDims && `${fmt(cm(shownDims.width))} × ${fmt(cm(shownDims.depth))} × ${fmt(cm(shownDims.height))} cm`}
                  {` · ${target ? 'medidas ajustadas' : DIMS_SOURCE_LABEL[result.dimsSource]}`}
                  {turns ? ` · frente girada ${turns * 90}°` : ''}
                  {` · ${thousands(result.liteTriangles)} triângulos (leve) · ${thousands(result.detailTriangles)} (render)`}
                </span>
              </div>
              {result.stretched && !target && (
                <p className="spn-hint" style={{ marginTop: 0 }}>
                  As medidas informadas pediram proporções bem diferentes das da foto. Confira o bloco nas vistas.
                </p>
              )}
            </>
          ) : stageImage || working || submitting ? (
            <div style={S.frame}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {stageImage && <img src={stageImage} alt="Foto do objeto" style={S.img} />}
              {(working || submitting) && (
                <div style={S.overlay} role="status">
                  <span>{submitting ? 'Enviando…' : `${PHASE_LABEL[job?.phase ?? 'fila']} · ${mmss(elapsed)}`}</span>
                  <span style={{ fontSize: 11, opacity: 0.7 }}>costuma levar poucos minutos</span>
                </div>
              )}
              {done && !liteGlb && !error && (
                <div style={S.overlay} role="status"><span>Abrindo o bloco…</span></div>
              )}
            </div>
          ) : (
            <>
              <button type="button" style={{ ...S.drop, ...(dragging ? S.dropOn : null) }} onClick={() => pick('front')}>
                <b>Envie a foto do objeto, de frente</b>
                <span>Arraste aqui, clique para escolher ou cole (Ctrl+V / ⌘V)</span>
                <span style={{ fontSize: 11.5, color: 'var(--color-text-tertiary)' }}>
                  Móvel, louça, luminária, eletro, planta · foto de catálogo ou do celular · JPG, PNG ou WebP até 15 MB
                </span>
              </button>
              {recent.length > 0 && (
                <div className="spn-field" style={{ marginTop: 4 }}>
                  <span className="spn-field-label">Seus blocos</span>
                  <div style={S.recent}>
                    {recent.map(r => (
                      <button key={r.id} type="button" style={S.recentCard} onClick={() => openJob(r.id, r)}
                        title={r.info.name}>
                        <span style={S.recentThumb}>
                          {(r.previewUrl || r.sourceUrl) && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={(r.previewUrl || r.sourceUrl)!} alt="" style={S.recentImg} />
                          )}
                        </span>
                        <span style={S.recentName}>{r.info.name}</span>
                        <span style={S.recentMeta}>
                          {r.status === 'processing' ? 'gerando…' : r.status === 'failed' ? 'falhou' : CATEGORIES[r.info.category].label}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }}
            onChange={e => { const f = e.target.files?.[0]; if (f) loadFile(pickSlotRef.current, f); e.target.value = '' }} />
        </div>
      </div>
    </div>
  )
}

function DimsInputs({ value, onChange, disabled, placeholder }: {
  value: DimsText
  onChange: (v: DimsText) => void
  disabled?: boolean
  placeholder?: Partial<DimsText>
}) {
  const fields: { k: keyof DimsText; label: string }[] = [
    { k: 'width', label: 'Largura' }, { k: 'depth', label: 'Profundidade' }, { k: 'height', label: 'Altura' },
  ]
  return (
    <div style={S.dims}>
      {fields.map(f => (
        <label key={f.k} style={S.dimField}>
          <input className="spn-input" inputMode="decimal" value={value[f.k]} disabled={disabled}
            placeholder={placeholder?.[f.k] ?? ''} aria-label={`${f.label} em centímetros`}
            onChange={e => onChange({ ...value, [f.k]: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 7) })}
            style={{ textAlign: 'center', fontVariantNumeric: 'tabular-nums', padding: '10px 6px' }} />
          <span style={S.dimLabel}>{f.label}</span>
        </label>
      ))}
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  panelBody: { display: 'flex', flexDirection: 'column', gap: 16 },
  topbar: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexShrink: 0 },
  pageTitle: { fontSize: 10, letterSpacing: '0.24em', textTransform: 'uppercase', color: 'var(--color-text-tertiary)', fontWeight: 600 },
  switchPill: { alignSelf: 'flex-start', fontSize: 11, padding: '5px 12px', textDecoration: 'none', whiteSpace: 'nowrap', marginTop: -6 },
  slots: { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 },
  slotWrap: { display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 },
  slot: { position: 'relative', aspectRatio: '1', borderRadius: 10, overflow: 'hidden', border: '0.5px solid var(--glass-line-strong)', background: 'var(--color-input)', color: 'var(--color-text-tertiary)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'inherit' },
  slotEmpty: { borderStyle: 'dashed', background: 'transparent' },
  slotOff: { opacity: 0.4, cursor: 'not-allowed' },
  slotImg: { width: '100%', height: '100%', objectFit: 'cover' },
  slotBusy: { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.45)', color: '#fff', fontSize: 14 },
  slotLabel: { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, fontSize: 10.5, color: 'var(--color-text-tertiary)' },
  slotX: { background: 'none', border: 'none', padding: 0, color: 'var(--color-text-tertiary)', cursor: 'pointer', fontSize: 12, lineHeight: 1, fontFamily: 'inherit' },
  warning: { padding: '10px 12px', borderRadius: 'var(--r-inner)', fontSize: 12, lineHeight: 1.45, color: 'var(--color-text-primary)' },
  dims: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 },
  dimField: { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 },
  dimLabel: { fontSize: 10.5, color: 'var(--color-text-tertiary)', textAlign: 'center' },
  downloads: { display: 'flex', flexDirection: 'column', gap: 6 },
  dlRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 12px', borderRadius: 'var(--r-inner)', border: 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', color: 'var(--color-text-primary)' },
  dlTitle: { fontSize: 12.5, fontWeight: 600 },
  dlSub: { fontSize: 11, color: 'var(--color-text-tertiary)', lineHeight: 1.35 },
  dlIcon: { fontSize: 14, color: 'var(--color-text-secondary)', flexShrink: 0, width: 16, textAlign: 'center' },
  linkBtn: { fontSize: 11, color: 'var(--color-text-tertiary)', background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', textDecoration: 'none' },
  toggle: { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--color-text-tertiary)', cursor: 'pointer' },
  stage: { minHeight: 0, borderRadius: 'var(--r-card)', overflow: 'hidden', display: 'flex', flexDirection: 'column' },
  stageBody: { flex: 1, minHeight: 0, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 14 },
  stageOn: { outline: '1px dashed var(--color-border-focus)', outlineOffset: -6 },
  viewer: { position: 'relative', flex: 1, minHeight: 320, borderRadius: 12, overflow: 'hidden' },
  frame: { position: 'relative', flex: 1, minHeight: 280, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  img: { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: 10 },
  overlay: { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, background: 'rgba(0,0,0,0.45)', color: '#fff', fontSize: 13, borderRadius: 10, fontVariantNumeric: 'tabular-nums', textAlign: 'center', padding: 16 },
  drop: { flex: 1, minHeight: 280, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, border: '1px dashed var(--glass-line-strong)', borderRadius: 12, background: 'transparent', color: 'var(--color-text-secondary)', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, padding: 16, textAlign: 'center' },
  dropOn: { borderColor: 'var(--color-border-focus)', background: 'var(--color-chip-hover)' },
  metaRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' },
  recent: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 10 },
  recentCard: { display: 'flex', flexDirection: 'column', gap: 4, background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', minWidth: 0 },
  recentThumb: { aspectRatio: '1', borderRadius: 10, overflow: 'hidden', background: 'var(--color-input)', border: '0.5px solid var(--glass-line)' },
  recentImg: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  recentName: { fontSize: 11.5, color: 'var(--color-text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  recentMeta: { fontSize: 10.5, color: 'var(--color-text-tertiary)' },
}
