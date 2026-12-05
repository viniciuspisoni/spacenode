'use client'

// Blocos 3D 3.0 — da foto ao bloco que entra no SketchUp, no Archicad e no
// Revit. Na identidade do 3.0 (Dashboard, Histórico, LP): título grande, palco
// à esquerda, painel com seções numeradas à direita (Blocos3D.module.css):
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
import { SELLABLE_PLANS } from '@/lib/plans'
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
import st from './Blocos3D.module.css'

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

// "Tudo" fica fora da lista: é a pílula embaixo dela.
const DOWNLOADS: { kind: PackageKind; title: string; sub: (ifc: string) => string }[] = [
  { kind: 'sketchup', title: 'SketchUp', sub: () => 'COLLADA para qualquer versão + GLB com PBR (2025 ou mais novo)' },
  { kind: 'bim', title: 'Archicad e Revit', sub: () => 'OBJ com texturas (objeto GDL, família) + IFC 4' },
  { kind: 'ifc', title: 'IFC 4', sub: ifc => ifc },
  { kind: 'dxf', title: 'Símbolo 2D', sub: () => 'DXF com planta, frente e lateral, em metros' },
  { kind: 'render', title: 'Render', sub: () => 'GLB com mais detalhe: Twinmotion, D5, Enscape, Lumion' },
]

const VIEWS: { value: BlockView; label: string }[] = [
  { value: '3d', label: '3D' },
  { value: 'frente', label: 'Frente' },
  { value: 'planta', label: 'Planta' },
  { value: 'lateral', label: 'Lateral' },
]

const CHEAPEST_PLAN = SELLABLE_PLANS.reduce((min, p) => (p.monthlyPrice < min.monthlyPrice ? p : min), SELLABLE_PLANS[0])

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
const num = (n: number) => n.toLocaleString('pt-BR')
const pad2 = (n: number) => String(n).padStart(2, '0')
// Título em frase terminada em ponto, como a LP ("Lê." "Sem sair do SketchUp.").
const sentence = (s: string) => `${s.trim().replace(/[.!?…]+$/, '') || 'Bloco'}.`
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
  const pageRef = useRef<HTMLDivElement>(null)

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
  const failed = job?.status === 'failed'
  const dimsLine = shownDims ? `${fmt(cm(shownDims.width))} × ${fmt(cm(shownDims.depth))} × ${fmt(cm(shownDims.height))}` : ''
  const missing = Math.max(0, nodes - credits)

  const titleMain = done && resultInfo ? sentence(resultInfo.name)
    : working || submitting ? 'Gerando o bloco.'
    : 'Da foto ao bloco.'
  // A fase fica no palco (com o tempo); o título diz qual bloco está sendo feito.
  const titleSub = done ? 'Pronto para SketchUp, Archicad e Revit.'
    : submitting ? 'Enviando as fotos.'
    : working && job ? sentence(job.info.name)
    : 'Para SketchUp, Archicad e Revit.'
  const jobIfc = job ? (job.info.predefined && job.info.predefined !== 'NOTDEFINED'
    ? `${CATEGORIES[job.info.category].ifcClass} · ${job.info.predefined}` : CATEGORIES[job.info.category].ifcClass) : ''
  const jobDims = job?.dimsCm
    ? [job.dimsCm.width, job.dimsCm.depth, job.dimsCm.height].map(v => (v ? fmt(v) : '—')).join(' × ') + ' cm'
    : 'as que o modelo calcular'

  const openRecent = (r: Blocos3D3JobView) => {
    openJob(r.id, r)
    pageRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <div ref={pageRef} className={st.page}>
      <div className={st.wrap}>
        <header className={`${st.section} ${st.hero}`}>
          <div className={st.heroTop}>
            <p className={st.eyebrow}>Blocos 3D 3.0</p>
            <div className={st.heroLinks}>
              <Link href="/app/blocos-3d?classico=1" className={st.linkCta}>Versão clássica</Link>
              <Link href="/app/billing" className={st.balance}>
                <span className={st.balanceDot} aria-hidden="true" />
                <b>{num(credits)}</b> nodes
              </Link>
            </div>
          </div>
          <h1 className={st.title}>
            {titleMain}
            <span>{titleSub}</span>
          </h1>
        </header>

        <section className={`${st.section} ${st.work}`} aria-label="Bloco">
          {/* ── Palco ── */}
          <div className={st.stage}>
            {done && liteGlb && result ? (
              <>
                <div className={st.stageBar}>
                  <div className={st.tabs} role="group" aria-label="Vista">
                    {VIEWS.map(v => (
                      <button key={v.value} type="button" className={st.tab} aria-pressed={view === v.value}
                        onClick={() => setView(v.value)}>
                        {v.label}
                      </button>
                    ))}
                  </div>
                  <div className={st.stageTools}>
                    <button type="button" className={st.linkCta} onClick={turnFront}
                      title="Se a vista Frente não mostra a frente do objeto, gire até mostrar. Vale para todos os arquivos.">
                      Girar a frente <span aria-hidden="true">↻</span>
                    </button>
                    <button type="button" className={st.chip} aria-pressed={showBox} onClick={() => setShowBox(b => !b)}>
                      Caixa de medidas
                    </button>
                  </div>
                </div>
                <div className={st.stageBox}>
                  <div className={st.viewer}>
                    <BlockViewer glb={liteGlb} scale={viewerScale} turns={turns} view={view} showBox={showBox} />
                  </div>
                </div>
                <div className={st.facts}>
                  <div className={st.fact}>
                    <strong>{dimsLine}</strong>
                    <span>
                      cm · {target ? 'medidas ajustadas' : DIMS_SOURCE_LABEL[result.dimsSource]}
                      {turns ? ` · frente girada ${turns * 90}°` : ''}
                    </span>
                  </div>
                  <div className={st.fact}>
                    <strong>{thousands(result.liteTriangles)}</strong>
                    <span>triângulos na versão leve, a do projeto</span>
                  </div>
                  <div className={st.fact}>
                    <strong>{thousands(result.detailTriangles)}</strong>
                    <span>triângulos na versão de render</span>
                  </div>
                </div>
                {result.stretched && !target && (
                  <p className={st.note}>
                    As medidas informadas pediram proporções bem diferentes das da foto. Confira o bloco nas vistas.
                  </p>
                )}
              </>
            ) : (
              <div className={`${st.stageBox} ${dragging ? st.stageOn : ''}`} {...dropHandlers}>
                {stageImage || working || submitting || done ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {stageImage && <img className={st.photo} src={stageImage} alt="Foto do objeto" />}
                    {(working || submitting) && (
                      <div className={st.overlay} role="status">
                        <p className={st.eyebrow}>{submitting ? 'Enviando' : PHASE_LABEL[job?.phase ?? 'fila']}</p>
                        <span className={st.timer}>{mmss(elapsed)}</span>
                        <small>Costuma levar poucos minutos. Pode sair desta tela: o bloco continua sendo feito.</small>
                        <div className={st.scan} aria-hidden="true" />
                      </div>
                    )}
                    {done && !liteGlb && !error && (
                      <div className={st.overlay} role="status">
                        <p className={st.eyebrow}>Abrindo o bloco…</p>
                        <div className={st.scan} aria-hidden="true" />
                      </div>
                    )}
                  </>
                ) : (
                  <button type="button" className={st.drop} onClick={() => pick('front')}>
                    <span className={st.dropPlus} aria-hidden="true">+</span>
                    <span className={st.dropTitle}>
                      Envie a foto do objeto.
                      <span>De frente, inteiro na imagem.</span>
                    </span>
                    <span className={st.dropFoot}>
                      <span className={st.forPointer}><b>Arraste aqui, clique ou cole</b> (Ctrl+V / ⌘V).</span>
                      <span className={st.forTouch}><b>Toque para escolher ou fotografar.</b></span>
                      <span>Móvel, louça, luminária, eletro ou planta. Foto de catálogo ou do celular. JPG, PNG ou WebP até 15 MB.</span>
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* ── Painel ── */}
          <aside className={st.panel}>
            {done && resultInfo ? (
              <>
                <div className={st.block}>
                  <div className={st.blockHead}>
                    <span className={st.blockN}>01</span>
                    <h2 className={st.h2}>O bloco</h2>
                  </div>
                  <label className={st.field}>
                    <span className={st.label}>Nome</span>
                    <input className={st.input} value={resultInfo.name} maxLength={80}
                      onChange={e => setResultInfo({ ...resultInfo, name: e.target.value })} />
                  </label>
                  <label className={st.field}>
                    <span className={st.label}>Categoria</span>
                    <select className={st.select} value={resultInfo.category}
                      onChange={e => {
                        const category = e.target.value as BlockCategory
                        setResultInfo({ ...resultInfo, category, predefined: predefinedFor(category) })
                      }}>
                      {CATEGORY_ORDER.map(c => <option key={c} value={c}>{CATEGORIES[c].label}</option>)}
                    </select>
                  </label>
                  <p className={st.hint}>{ifcText} · camada {CATEGORIES[resultInfo.category].layer}</p>
                </div>

                <div className={st.block}>
                  <div className={st.blockHead}>
                    <span className={st.blockN}>02</span>
                    <h2 className={st.h2}>Medidas<small>cm</small></h2>
                  </div>
                  <DimsInputs value={adjust} onChange={setAdjust} />
                  <p className={st.hint}>Ajuste e baixe de novo: o bloco é reescalado aqui, sem nova geração.</p>
                </div>

                <div className={st.block}>
                  <div className={st.blockHead}>
                    <span className={st.blockN}>03</span>
                    <h2 className={st.h2}>Baixar</h2>
                  </div>
                  <ul className={st.dls}>
                    {DOWNLOADS.map((d, i) => (
                      <li key={d.kind}>
                        <button type="button" className={st.dl} onClick={() => void handleDownload(d.kind)}
                          disabled={!!busyKind || !liteGlb}>
                          <span className={st.dlN}>{pad2(i + 1)}</span>
                          <span className={st.dlText}>
                            <strong>{d.title}</strong>
                            <small>{d.sub(ifcText)}</small>
                          </span>
                          <span className={st.dlIcon} aria-hidden="true">{busyKind === d.kind ? '…' : '↓'}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className={st.dlAll}>
                    <button type="button" className={st.cta} onClick={() => void handleDownload('tudo')}
                      disabled={!!busyKind || !liteGlb}>
                      {busyKind === 'tudo' ? 'Montando o pacote…' : 'Baixar tudo'} <span aria-hidden="true">↓</span>
                    </button>
                    <small>Um .zip com todos os formatos e o passo a passo de cada programa.</small>
                  </div>
                </div>

                <div className={st.panelFoot}>
                  {error && <p className={st.error} role="alert" style={{ width: '100%', margin: 0 }}>{error}</p>}
                  <button type="button" className={st.ghost} onClick={resetAll}>Novo bloco</button>
                </div>
              </>
            ) : working && job ? (
              // Gerando: o resumo do pedido (vale também ao reabrir a página no meio).
              <>
                <div className={st.block}>
                  <div className={st.blockHead}>
                    <h2 className={st.h2}>O pedido</h2>
                  </div>
                  <dl className={st.summary}>
                    <div><dt>Nome</dt><dd>{job.info.name}</dd></div>
                    <div><dt>Categoria</dt><dd>{CATEGORIES[job.info.category].label}<small>{jobIfc}</small></dd></div>
                    <div><dt>Fotos</dt><dd>{job.imageCount} {job.imageCount === 1 ? 'foto' : 'fotos'}</dd></div>
                    <div><dt>Medidas</dt><dd>{jobDims}</dd></div>
                  </dl>
                </div>
                <div className={st.buy}>
                  {error && <p className={st.error} role="alert">{error}</p>}
                  <div className={st.buyRow}>
                    <div className={st.price}>
                      <strong>{num(job.nodesCost || nodes)}</strong>
                      <span>nodes<small>já descontados do saldo</small></span>
                    </div>
                    <button type="button" className={st.cta} disabled>Gerando · {mmss(elapsed)}</button>
                  </div>
                  <p className={st.hint}>Se a geração falhar, os nodes voltam para o saldo.</p>
                </div>
              </>
            ) : (
              <>
                <div className={st.block}>
                  <div className={st.blockHead}>
                    <span className={st.blockN}>01</span>
                    <h2 className={st.h2}>Fotos</h2>
                  </div>
                  <div className={st.slots}>
                    {VIEW_SLOTS.map((v, i) => {
                      const s = slots[v]
                      const enabled = i === 0 || !!slots[VIEW_SLOTS[i - 1]]
                      return (
                        <div key={v} className={st.slot}>
                          <button type="button"
                            className={`${st.slotBtn} ${s ? st.slotFull : ''} ${enabled ? '' : st.slotOff}`}
                            onClick={() => enabled && !working && pick(v)} disabled={!enabled || working || submitting}
                            title={enabled ? `Foto: ${VIEW_LABEL[v].toLowerCase()}` : 'Preencha a vista anterior primeiro'}
                            aria-label={`${s ? 'Trocar' : 'Enviar'} a foto: ${VIEW_LABEL[v].toLowerCase()}`}>
                            {s ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={s.preview} alt="" />
                            ) : <span aria-hidden="true">+</span>}
                            {s?.uploading && <span className={st.slotBusy}>…</span>}
                          </button>
                          <span className={st.slotLabel}>
                            {VIEW_LABEL[v]}
                            {s && !working && (
                              <button type="button" className={st.slotX} onClick={() => removeSlot(v)}
                                aria-label={`Tirar ${VIEW_LABEL[v]}`}>×</button>
                            )}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                  <p className={st.hint}>
                    A frente basta. Mais ângulos melhoram as costas e os lados, pelo mesmo preço.
                    {VIEW_SLOTS.some(v => slots[v]?.small) && ' Foto com menos de 512 px sai com menos detalhe.'}
                  </p>
                </div>

                <div className={st.block}>
                  <div className={st.blockHead}>
                    <span className={st.blockN}>02</span>
                    <h2 className={st.h2}>O objeto</h2>
                  </div>
                  {info ? (
                    <>
                      <label className={st.field}>
                        <span className={st.label}>Nome</span>
                        <input className={st.input} value={info.name} maxLength={80} disabled={working}
                          onChange={e => setInfo({ ...info, name: e.target.value })} />
                      </label>
                      <label className={st.field}>
                        <span className={st.label}>Categoria</span>
                        <select className={st.select} value={info.category} disabled={working}
                          onChange={e => {
                            const category = e.target.value as BlockCategory
                            setInfo({ ...info, category, predefined: predefinedFor(category) })
                          }}>
                          {CATEGORY_ORDER.map(c => <option key={c} value={c}>{CATEGORIES[c].label}</option>)}
                        </select>
                      </label>
                      <p className={st.hint}>{ifcText} · camada {CATEGORIES[info.category].layer}</p>
                    </>
                  ) : (
                    <p className={st.hint} style={{ marginTop: 0 }}>
                      {readingBusy ? 'Lendo a foto…' : 'Com a foto da frente, a tela preenche o nome, a categoria BIM e as medidas prováveis. Sem custo.'}
                    </p>
                  )}
                  {reading?.warning && <p className={st.note} role="note">{reading.warning}</p>}
                </div>

                <div className={st.block}>
                  <div className={st.blockHead}>
                    <span className={st.blockN}>03</span>
                    <h2 className={st.h2}>Medidas reais<small>cm</small></h2>
                  </div>
                  <DimsInputs value={dimsText} onChange={setDimsText} disabled={working || submitting}
                    placeholder={{
                      width: est?.width ? `≈ ${fmt(est.width)}` : '',
                      depth: est?.depth ? `≈ ${fmt(est.depth)}` : '',
                      height: est?.height ? `≈ ${fmt(est.height)}` : '',
                    }} />
                  <p className={st.hint}>
                    Com as medidas do catálogo, o bloco sai na escala exata. Em branco, vale a medida que o modelo calcula.
                  </p>
                </div>

                <div className={st.buy}>
                  {error && <p className={st.error} role="alert">{error}</p>}
                  {noNodes ? (
                    <div className={st.short}>
                      <p>
                        Faltam {num(missing)} {missing === 1 ? 'node' : 'nodes'} para este bloco.
                        <span>Ele custa {num(nodes)} · você tem {num(credits)}.</span>
                      </p>
                      <div className={st.track} role="meter" aria-label="Saldo para este bloco"
                        aria-valuemin={0} aria-valuemax={nodes} aria-valuenow={Math.min(credits, nodes)}>
                        <div className={st.fill} style={{ width: `${Math.round(Math.min(1, credits / nodes) * 100)}%` }} />
                      </div>
                      <div className={st.shortRow}>
                        <Link href="/app/billing" className={st.cta}>Ver planos <span aria-hidden="true">→</span></Link>
                        <small>a partir de R$ {CHEAPEST_PLAN.monthlyPrice}/mês</small>
                      </div>
                    </div>
                  ) : (
                    <div className={st.buyRow}>
                      <div className={st.price}>
                        <strong>{num(nodes)}</strong>
                        <span>
                          nodes
                          <small>uma a quatro fotos, mesmo preço</small>
                        </span>
                      </div>
                      <button type="button" className={st.cta} onClick={handleSubmit} disabled={!canSubmit}>
                        {submitting ? 'Enviando…' : <>Gerar bloco <span aria-hidden="true">→</span></>}
                      </button>
                    </div>
                  )}
                  {failed && (
                    <p className={st.hint}>
                      <button type="button" className={st.linkCta} onClick={resetAll}>Começar outro bloco</button>
                    </p>
                  )}
                </div>
              </>
            )}
          </aside>
        </section>

        {recent.length > 0 && !working && !submitting && (
          <section className={`${st.section} ${st.more}`} aria-labelledby="blocos-recentes">
            <div className={st.head}>
              <p className={st.eyebrow} id="blocos-recentes">Seus blocos</p>
            </div>
            <ul className={st.recentGrid}>
              {recent.map(r => (
                <li key={r.id}>
                  <button type="button" className={st.recent} onClick={() => openRecent(r)} title={r.info.name}>
                    <span className={st.recentMedia}>
                      {(r.previewUrl || r.sourceUrl) && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={(r.previewUrl || r.sourceUrl)!} alt="" loading="lazy" />
                      )}
                    </span>
                    <span className={st.recentText}>
                      <span>{r.info.name}</span>
                      <small className={r.status === 'failed' ? st.recentFail : undefined}>
                        {r.status === 'processing' ? 'gerando…' : r.status === 'failed' ? 'falhou' : CATEGORIES[r.info.category].label}
                      </small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden
        onChange={e => { const f = e.target.files?.[0]; if (f) loadFile(pickSlotRef.current, f); e.target.value = '' }} />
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
    <div className={st.dims}>
      {fields.map(f => (
        <label key={f.k} className={st.dim}>
          <input className={st.input} inputMode="decimal" value={value[f.k]} disabled={disabled}
            placeholder={placeholder?.[f.k] ?? ''} aria-label={`${f.label} em centímetros`}
            onChange={e => onChange({ ...value, [f.k]: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 7) })} />
          <span>{f.label}</span>
        </label>
      ))}
    </div>
  )
}
