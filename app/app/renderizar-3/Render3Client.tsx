'use client'

// Renderizar 3.0 — painel enxuto (protótipo aprovado em 30/11):
//   • sem Interior/Exterior e sem Cena: a leitura do print decide
//   • Luz: Original / Dia / Entardecer / Noite + luminárias
//   • Materiais: as superfícies LIDAS do print, cada uma com "+ amostra"
//     (e "do escritório" quando a equipe salvou materiais nos estilos)
//   • Motor: Rigel, Antares, Quasar, Sirius ou Vega 3.0 (lib/render3/config)
//   • Link para o Renderizar clássico (Vega, Pulsar, Quasar, Orion)
//   • "Informações do projeto": texto opcional, sempre à vista (era "Acrescentar à cena")
//   • Arrastar o print para a área da imagem, ou colar com Ctrl+V
//   • Guia da primeira imagem (Render3Guide) para quem chega pelo "Como usar",
//     por #guia ou na primeira visita sem render concluído
//   • Render de motor só 2K (Rigel, Sirius): "Ampliar 4K" e "Ampliar 8K" no
//     próprio resultado, pelo Ampliar 3.0 (/api/upscale3 com o id do render).
//     O ampliado toma o lugar do render na tela e no "Baixar"; tocar de novo
//     no tamanho pronto volta ao 2K
//   • "comparar" no palco: print × render em cortina (CompareSlider), no lugar
//     do antigo "ver original" — arrastado até a ponta, mostra o print inteiro.
//     Compara com o que está na tela (2K ou o ampliado)

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import CompareSlider from '@/components/app/CompareSlider'
import { track } from '@/lib/analytics/client'
import { openNodi } from '@/lib/nodi/events'
import type { RenderOnboardingSource } from '@/lib/onboarding'
import {
  RENDER3_GUIDE_DISMISSED_KEY, RENDER3_GUIDE_SURFACE, RENDER3_GUIDE_VERSION,
  render3GuidePhase, shouldOpenRender3Guide,
} from '@/lib/onboarding/render3-guide'
import Render3Guide, { type Render3GuideNext, type Render3GuidePanel } from '@/components/app/Render3Guide'
import { uploadDirect } from '@/lib/storage/direct-upload-client'
import { errMsg, jsonOrNull } from '@/lib/http/fetch-json'
import { urlToFile } from '@/lib/http/url-to-file'
import { UPSCALE3_TARGETS, factorForTarget, resultDims, type Upscale3Dims, type Upscale3Target } from '@/lib/upscale3/scale'
import { FIXTURE_LIGHT_LABELS, type FixtureLights } from '@/lib/ai/fixture-lights'
import type { Render3Light } from '@/lib/render3/prompt'
import type { Render3EngineId, Render3Quality } from '@/lib/render3/config'
import type { Render3Surface } from '@/lib/render3/read'
import { matchesStyle, styleSummary, teamMaterials, type TeamStyle } from '@/lib/equipe/styles'
import {
  ChoiceGroup, ContextPanel, PillGroup, RowIcon, SettingGroup, SettingRow, summarize,
} from '@/components/app/glass'

export interface Render3EngineView {
  id: Render3EngineId
  name: string
  nodes: number
  options: number
  /** Nodes em 4K; nulo = o motor só gera em 2K. */
  uhdNodes: number | null
}

const QUALITY_LABELS: Record<Render3Quality, string> = { '2k': '2K', '4k': '4K' }

type SheetId = 'luz' | 'materiais' | 'motor' | 'estilo'

/** Guia da primeira imagem — decidido no servidor (page.tsx). */
export interface Render3GuideSetup {
  userId: string
  /** ?onboarding= do "Como usar": modelo ou foto. */
  source: RenderOnboardingSource | null
  /** Conta sem render concluído: o guia abre sozinho até ser fechado. */
  firstRender: boolean
  /** NODI_ENABLED: mostra "Perguntar ao Nodi". */
  nodi: boolean
}

const LIGHT_LABELS: Record<Render3Light, string> = {
  original: 'Original', dia: 'Dia', entardecer: 'Entardecer', noite: 'Noite',
}
const MAX_SAMPLES = 4
const IMAGE_MIME = ['image/jpeg', 'image/png', 'image/webp']

interface Output { url: string; renderId: string | null; variant: 'base' | 'v2' }

/** Render ampliado pelo Ampliar 3.0, guardado por render (chave = URL do render). */
interface Upscaled { url: string; width: number; height: number; bytes: number | null; format: 'png' | 'jpeg' }

const px = (n: number) => n.toLocaleString('pt-BR')
const fileSize = (bytes: number) => bytes < 1024 * 1024
  ? `${px(Math.round(bytes / 1024))} KB`
  : `${(bytes / (1024 * 1024)).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`

function downloadImage(url: string, label = 'render') {
  const name = `spacenode-${label}.${(url.split('?')[0].match(/\.(png|jpe?g|webp)$/i)?.[1] ?? 'png').toLowerCase().replace('jpeg', 'jpg')}`
  const a = document.createElement('a')
  a.href = `/api/download?url=${encodeURIComponent(url)}&filename=${encodeURIComponent(name)}`
  a.download = name
  document.body.appendChild(a); a.click(); document.body.removeChild(a)
}

export default function Render3Client({ initialCredits, engines, defaultEngine, teamStyles = [], initialStyleId = null, guide = null, upscale = null }: {
  /** Guia da primeira imagem. Nulo = sem guia (ex.: testes de tela). */
  guide?: Render3GuideSetup | null
  /** Ampliar 3.0 ligado (UPSCALE3_ENABLED): preço do clique. Nulo esconde os botões 4K / 8K. */
  upscale?: { nodes: number } | null
  initialCredits: number
  engines: Render3EngineView[]
  defaultEngine: Render3EngineId
  /** Estilos do escritório (Equipe 3.0, Pro em diante). Vazio esconde a linha. */
  teamStyles?: TeamStyle[]
  /** Estilo aplicado ao abrir: ?estilo= ou o padrão do escritório. */
  initialStyleId?: string | null
}) {
  const startStyle = teamStyles.find(s => s.id === initialStyleId) ?? null
  const engineOf = (s: TeamStyle) => (s.engine && engines.some(x => x.id === s.engine) ? s.engine : defaultEngine)
  const fileRef = useRef<HTMLInputElement>(null)
  const [credits, setCredits] = useState(initialCredits)
  const [preview, setPreview] = useState<string | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [inputUrl, setInputUrl] = useState<string | null>(null)
  const [projectType, setProjectType] = useState<'interior' | 'exterior'>('interior')
  const [surfaces, setSurfaces] = useState<Render3Surface[]>([])
  const [readingOk, setReadingOk] = useState(true)

  const [sheet, setSheet] = useState<SheetId | null>(null)
  const [light, setLight] = useState<Render3Light>(startStyle?.light ?? 'original')
  const [fixtures, setFixtures] = useState<FixtureLights>(startStyle?.fixtures ?? 'preserve')
  const [engine, setEngine] = useState<Render3EngineId>(startStyle ? engineOf(startStyle) : defaultEngine)
  const [quality, setQuality] = useState<Render3Quality>('2k')
  const [sceneText, setSceneText] = useState(startStyle?.sceneText ?? '')
  const [styleId, setStyleId] = useState<string | null>(startStyle?.id ?? null)
  /** Amostra por superfície (chave = nome da superfície no painel). */
  const [samples, setSamples] = useState<Record<string, string>>({})
  const [uploadingSample, setUploadingSample] = useState<string | null>(null)
  /** Superfície com a lista "do escritório" aberta. */
  const [pickFor, setPickFor] = useState<string | null>(null)

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [outputs, setOutputs] = useState<Output[]>([])
  const [selected, setSelected] = useState(0)
  /** Print × render em cortina no palco. */
  const [comparing, setComparing] = useState(false)
  /** Medidas do print na tela (a cortina tem a proporção dele, como no clássico). */
  const [printDims, setPrintDims] = useState<{ url: string; width: number; height: number } | null>(null)
  useEffect(() => {
    if (!preview) return
    const img = new Image()
    img.onload = () => setPrintDims({ url: preview, width: img.naturalWidth, height: img.naturalHeight })
    img.src = preview
  }, [preview])
  /** Motor que gerou os renders na tela (o seletor pode ter mudado depois). */
  const [outputsEngine, setOutputsEngine] = useState<Render3EngineId | null>(null)

  // ── Ampliar 4K / 8K (motores só 2K) ───────────────────────────────────────
  /** Medidas reais de cada render, lidas da própria imagem. */
  const [outDims, setOutDims] = useState<Record<string, Upscale3Dims>>({})
  /** Versões ampliadas de cada render. */
  const [upscaled, setUpscaled] = useState<Record<string, Partial<Record<Upscale3Target, Upscaled>>>>({})
  /** Tamanho na tela para o render escolhido; nulo = o render como saiu (2K). */
  const [view, setView] = useState<Upscale3Target | null>(null)
  const [upscaling, setUpscaling] = useState<Upscale3Target | null>(null)
  const [upElapsed, setUpElapsed] = useState(0)
  const upTimer = useRef<ReturnType<typeof setInterval> | null>(null)
  useEffect(() => () => { if (upTimer.current) clearInterval(upTimer.current) }, [])

  const dimsAsked = useRef(new Set<string>())
  useEffect(() => {
    for (const o of outputs) {
      if (dimsAsked.current.has(o.url)) continue
      dimsAsked.current.add(o.url)
      const img = new Image()
      img.onload = () => setOutDims(prev => ({ ...prev, [o.url]: { width: img.naturalWidth, height: img.naturalHeight } }))
      img.src = o.url
    }
  }, [outputs])

  // ── Guia da primeira imagem ───────────────────────────────────────────────
  // Vindo do "Como usar" o servidor já sabe que abre; #guia e a primeira
  // visita dependem do navegador e abrem depois de montar (sem mismatch).
  const [guideOpen, setGuideOpen] = useState(Boolean(guide?.source))
  const guideKey = guide ? `${RENDER3_GUIDE_DISMISSED_KEY}:${guide.userId}` : null
  const guideSource = guide?.source ?? null
  const firstRender = guide?.firstRender ?? false

  useEffect(() => {
    if (!guide) return
    const raf = requestAnimationFrame(() => {
      let dismissed = false
      try { dismissed = !!guideKey && localStorage.getItem(guideKey) === '1' } catch {}
      if (shouldOpenRender3Guide({ source: guideSource, hash: window.location.hash, firstRender, dismissed })) setGuideOpen(true)
      // Recarregar a página não força o guia de novo: some o ?onboarding= e o #guia.
      const url = new URL(window.location.href)
      if (url.searchParams.has('onboarding') || url.hash === '#guia') {
        url.searchParams.delete('onboarding')
        window.history.replaceState(window.history.state, '', url.pathname + url.search)
      }
    })
    return () => cancelAnimationFrame(raf)
    // Só ao montar: as entradas vêm do servidor e não mudam na tela.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    track('renderizar_viewed', { first_render: firstRender, version: '3.0' })
  }, [firstRender])

  const guideEvent = useCallback((cta: string, props: Record<string, string | number | boolean | null> = {}) => {
    track('cta_clicked', { cta, surface: RENDER3_GUIDE_SURFACE, source: guideSource, flow_version: RENDER3_GUIDE_VERSION, ...props })
  }, [guideSource])

  const guidePhase = render3GuidePhase({ preparing, ready: Boolean(inputUrl), loading, hasOutput: outputs.length > 0 })
  const viewedPhase = useRef<string | null>(null)
  useEffect(() => {
    if (!guideOpen || viewedPhase.current === guidePhase) return
    viewedPhase.current = guidePhase
    guideEvent('onboarding_step_viewed', { step: guidePhase })
  }, [guideOpen, guidePhase, guideEvent])

  const closeGuide = (reason: 'close' | 'done') => {
    setGuideOpen(false)
    try { if (guideKey) localStorage.setItem(guideKey, '1') } catch {}
    guideEvent(reason === 'done' ? 'onboarding_guide_completed' : 'onboarding_guide_dismissed', { step: guidePhase })
  }
  const openPanelFromGuide = (panel: Render3GuidePanel) => {
    setSheet(panel)
    requestAnimationFrame(() => {
      const target = document.getElementById(`r3-${panel}`)
      target?.scrollIntoView({ block: 'nearest' })
      target?.focus({ preventScroll: true })
    })
    guideEvent('onboarding_config_opened', { panel })
  }
  const askNodiFromGuide = () => {
    guideEvent('onboarding_nodi_asked', { step: guidePhase })
    openNodi({ kbId: 'renderizar-como', title: 'Como renderizo a partir do meu modelo?' })
  }

  const q = engines.find(x => x.id === engine) ?? engines[0]
  // 4K só nos motores que geram nativo (Antares, Quasar e Vega 3.0). Trocar
  // para um motor só 2K volta a 2K sem perder a escolha para o próximo motor.
  const effQuality: Render3Quality = quality === '4k' && q.uhdNodes ? '4k' : '2k'
  const nodes = effQuality === '4k' && q.uhdNodes ? q.uhdNodes : q.nodes
  const sampleCount = Object.keys(samples).length
  // Materiais dos estilos da equipe: os do estilo aplicado primeiro.
  const officeMaterials = teamMaterials(teamStyles, styleId)

  // ── Print: upload direto → preparo + leitura no servidor (sem custo) ──────
  const handleFile = async (file: File, source: 'upload' | 'drop' | 'paste' = 'upload') => {
    if (loading || preparing || upscaling) return
    if (!IMAGE_MIME.includes(file.type)) { setError('Envie JPG, PNG ou WebP.'); return }
    track('render_reference_selected', { source, version: '3.0' })
    setError(null); setOutputs([]); setView(null); setSamples({}); setPickFor(null); setSurfaces([]); setInputUrl(null)
    setPreview(URL.createObjectURL(file)); setPreparing(true)
    try {
      const { key } = await uploadDirect(file, 'render-source', {}, { confirm: false })
      const res = await fetch('/api/render3/read', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sourceKey: key }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.inputUrl) throw new Error(data?.error ?? 'Não foi possível preparar a imagem.')
      setInputUrl(data.inputUrl)
      setProjectType(data.reading?.projectType === 'exterior' ? 'exterior' : 'interior')
      setSurfaces(Array.isArray(data.reading?.surfaces) ? data.reading.surfaces : [])
      setReadingOk(Boolean(data.readingOk))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível preparar a imagem.')
      setPreview(null)
    } finally {
      setPreparing(false)
    }
  }

  // ── Arrastar o print para a área da imagem, ou colar (Ctrl+V) ─────────────
  // A área inteira recebe o arquivo, com ou sem imagem na tela (pedido do
  // dono, 09/12). Arrastar com render pronto troca o print, como "trocar imagem".
  const [dragOver, setDragOver] = useState(false)
  const dragDepth = useRef(0)
  const busy = loading || preparing || upscaling !== null
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files')
  const stageDrag = {
    onDragEnter: (e: React.DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragDepth.current += 1
      if (!busy) setDragOver(true)
    },
    onDragOver: (e: React.DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = busy ? 'none' : 'copy'
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!hasFiles(e)) return
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (dragDepth.current === 0) setDragOver(false)
    },
    onDrop: (e: React.DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragDepth.current = 0
      setDragOver(false)
      const file = e.dataTransfer.files?.[0]
      if (file && !busy) handleFile(file, 'drop')
    },
  }

  // Print tirado com Win+Shift+S / Cmd+Ctrl+Shift+4 vai direto pela área de
  // transferência. Não interfere em quem está digitando num campo.
  const pasteRef = useRef<(file: File) => void>(() => {})
  useEffect(() => { pasteRef.current = file => { handleFile(file, 'paste') } })
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.closest('input, textarea, [contenteditable="true"]'))) return
      const item = Array.from(e.clipboardData?.items ?? []).find(i => i.kind === 'file' && IMAGE_MIME.includes(i.type))
      const file = item?.getAsFile()
      if (!file) return
      e.preventDefault()
      pasteRef.current(file)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])

  const handleSample = async (surface: string, file: File) => {
    if (!IMAGE_MIME.includes(file.type)) { setError('A amostra deve ser JPG, PNG ou WebP.'); return }
    if (file.size > 8 * 1024 * 1024) { setError('Amostra muito grande. Máximo 8 MB.'); return }
    setUploadingSample(surface); setError(null)
    try {
      const { url } = await uploadDirect(file, 'render-material', {}, { confirm: true })
      if (url) setSamples(prev => ({ ...prev, [surface]: url }))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao enviar a amostra.')
    } finally {
      setUploadingSample(null)
    }
  }

  const handleLight = (label: string) => {
    const next = (Object.keys(LIGHT_LABELS) as Render3Light[]).find(k => LIGHT_LABELS[k] === label) ?? 'original'
    setLight(next)
    // À noite o ambiente só se lê com as luminárias acesas; o usuário pode desfazer.
    if (next === 'noite' && fixtures === 'preserve') setFixtures('on')
  }

  // Estilo da equipe: aplica luz, luminárias, motor e texto de cena de uma vez.
  // Mexer depois num desses ajustes não desfaz o estilo; a linha só avisa.
  const applyStyle = (id: string) => {
    const s = teamStyles.find(x => x.id === id)
    setStyleId(s?.id ?? null)
    if (!s) return
    setLight(s.light); setFixtures(s.fixtures); setEngine(engineOf(s)); setSceneText(s.sceneText)
  }
  const activeStyle = teamStyles.find(s => s.id === styleId) ?? null
  const estiloSummary = activeStyle
    ? `${activeStyle.name}${matchesStyle(activeStyle, { light, fixtures, engine, sceneText }, defaultEngine) ? '' : ' · ajustado'}`
    : 'Nenhum'

  // ── Geração ───────────────────────────────────────────────────────────────
  const handleGenerate = async () => {
    if (!inputUrl || loading || upscaling) return
    if (credits < nodes) { setError('Nodes insuficientes.'); return }
    setError(null); setLoading(true); setSheet(null)
    try {
      const sampleList = surfaces
        .filter(s => samples[s.nome])
        .map(s => ({ url: samples[s.nome], surface: s.surface, where: s.where }))
      const res = await fetch('/api/render3', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inputUrl, engine, quality: effQuality, light, fixtures, projectType, samples: sampleList, sceneText }),
      })
      const data = await res.json().catch(() => null)
      if (typeof data?.totalBalance === 'number') setCredits(data.totalBalance)
      if (!res.ok || !Array.isArray(data?.outputs)) throw new Error(data?.error ?? 'Não conseguimos gerar agora.')
      setOutputs(data.outputs); setSelected(0); setComparing(false); setView(null); setOutputsEngine(engine)
      if (data.failed > 0) setError(`${data.failed === 1 ? 'Uma das opções falhou' : 'Algumas opções falharam'}; devolvemos ${data.refunded} nodes.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não conseguimos gerar agora.')
    } finally {
      setLoading(false)
    }
  }

  // Novo render: limpa só o ciclo da imagem atual e mantém luz, motor,
  // estilo e cena — o mesmo comportamento do "Iniciar novo render" do 2.x.
  const handleNewRender = () => {
    if (busy) return
    track('cta_clicked', { cta: 'render_new', version: '3.0' })
    if (preview?.startsWith('blob:')) URL.revokeObjectURL(preview)
    setPreview(null); setInputUrl(null); setOutputs([]); setSelected(0); setComparing(false); setView(null)
    setSurfaces([]); setSamples({}); setPickFor(null); setReadingOk(true); setError(null)
  }

  // ── Ampliar 4K / 8K ───────────────────────────────────────────────────────
  // Só no render de motor sem 4K nativo (Rigel, Sirius): nos outros, o 4K sai
  // do próprio motor (pedido do dono, 09/12). A escala vem das medidas reais
  // do render: 4K = a menor que chega a 3840 px no lado maior, 8K = 7680 px
  // (lib/upscale3/scale, factorForTarget). Um tamanho já ampliado não cobra de
  // novo: o botão só troca o que está na tela.
  const handleUpscale = async (target: Upscale3Target) => {
    const out = outputs[selected]
    if (!upscale || !out || busy) return
    // Com a cortina aberta, trocar o tamanho segue comparando (print × ampliado).
    if (upscaled[out.url]?.[target]) {
      setView(v => (v === target ? null : target))
      return
    }
    const d = outDims[out.url]
    const factor = d ? factorForTarget(d, target) : null
    if (!factor) return
    if (credits < upscale.nodes) { setError('Nodes insuficientes.'); return }
    track('cta_clicked', { cta: 'render_upscale', target, version: '3.0' })
    setError(null); setUpscaling(target); setUpElapsed(0)
    // O relógio começa no primeiro tique (Date.now fora do corpo do componente).
    let started = 0
    upTimer.current = setInterval(() => {
      const now = Date.now()
      if (!started) started = now - 250
      setUpElapsed(now - started)
    }, 250)
    try {
      // Com o id, o servidor lê o render no Storage. Sem ele (o Histórico
      // recusou a linha), a imagem sobe como no Ampliar.
      const source = out.renderId
        ? { renderId: out.renderId }
        : { sourceKey: (await uploadDirect(await urlToFile(out.url, 'render'), 'upscale-source', {}, { confirm: false })).key }
      const res = await fetch('/api/upscale3', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...source, factor }),
      })
      const data = await jsonOrNull(res)
      if (typeof data?.totalBalance === 'number') setCredits(data.totalBalance)
      if (!res.ok || typeof data?.url !== 'string') { setError(errMsg(data, 'Não conseguimos ampliar agora. Tente de novo.')); return }
      const up: Upscaled = {
        url: data.url,
        width: Number(data.width) || 0,
        height: Number(data.height) || 0,
        bytes: typeof data.bytes === 'number' ? data.bytes : null,
        format: data.format === 'png' ? 'png' : 'jpeg',
      }
      if (typeof data.totalBalance !== 'number') setCredits(c => c - upscale.nodes)
      // A imagem grande (8K ≈ 8 MB) carrega antes de trocar, com teto: depois
      // disso troca mesmo assim e o navegador termina de carregar na tela.
      const img = new Image()
      img.src = up.url
      await Promise.race([img.decode().catch(() => {}), new Promise(r => setTimeout(r, 20_000))])
      setUpscaled(prev => ({ ...prev, [out.url]: { ...prev[out.url], [target]: up } }))
      setView(target)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha de conexão. Tente de novo.')
    } finally {
      if (upTimer.current) clearInterval(upTimer.current)
      setUpscaling(null)
    }
  }

  const luzSummary = summarize([
    LIGHT_LABELS[light],
    fixtures === 'preserve' ? '' : `luminárias ${FIXTURE_LIGHT_LABELS[fixtures].toLowerCase()}`,
  ])
  const materiaisSummary = sampleCount
    ? `${sampleCount} amostra${sampleCount > 1 ? 's' : ''}`
    : 'Como no projeto'
  const motorSummary = `${q.name} · ${QUALITY_LABELS[effQuality]} · ${nodes} nodes`
  const current = outputs[selected]
  const renderedWith = engines.find(x => x.id === outputsEngine) ?? null
  const upscaleHere = !!upscale && !!current && !!renderedWith && renderedWith.uhdNodes === null
  const curDims = current ? outDims[current.url] : undefined
  const curUps = current ? upscaled[current.url] ?? {} : {}
  const shown = current && view ? curUps[view] : undefined
  // Antes de medir o render, os dois botões aparecem apagados (sem pulo de
  // layout no caso comum, 2048 px). Medido, some o alvo que ele não alcança.
  const upTargets = curDims ? UPSCALE3_TARGETS.filter(t => factorForTarget(curDims, t) !== null) : UPSCALE3_TARGETS
  const downloadCurrent = () => {
    if (!current) return
    track('cta_clicked', { cta: 'render_download', version: '3.0', size: shown ? view : '2K' })
    if (shown) downloadImage(shown.url, `render-${view!.toLowerCase()}`)
    else downloadImage(current.url)
  }
  const stageImage = current ? (shown?.url ?? current.url) : preview
  // Cortina print × o que está na tela. A proporção é a do print (como no
  // Renderizar clássico); até medir, a do render.
  const compareOn = comparing && !!current && !!preview
  const compareAspect = printDims && printDims.url === preview
    ? printDims.width / printDims.height
    : curDims ? curDims.width / curDims.height : 16 / 9
  const toggleCompare = () => {
    track('cta_clicked', { cta: 'render_compare', version: '3.0', open: !comparing })
    setComparing(v => !v)
  }
  const editHref = current
    ? `/app/editar?source=${encodeURIComponent(current.url)}&source_type=render${current.renderId ? `&source_id=${current.renderId}` : ''}`
    : null
  const upscaleHref = current ? `/app/upscale?source=${encodeURIComponent(current.url)}` : null

  return (
    <div className="spn-tool spn-render-workspace">
      <div className="spn-tool-panel spn-glass">
        <div className="spn-render-controls">
          <div className="spn-tool-panel-body" style={S.panelBody}>
            <div style={S.topbar}>
              <span style={S.pageTitle}>RENDERIZAR 3.0</span>
              <Link href="/app/billing" className="spn-balance spn-glass spn-glass--raised" style={{ textDecoration: 'none' }}>
                <span className="spn-balance-dot" aria-hidden />
                <b>{credits}</b> nodes
              </Link>
            </div>
            <Link href="/app/generate?classico=1" className="spn-pill" style={S.switchPill}>
              Motores clássicos →
            </Link>

            <SettingGroup>
              {teamStyles.length > 0 && (
                <SettingRow icon={<RowIcon name="scene" />} title="Estilo da equipe" value={estiloSummary} active={sheet === 'estilo'} controls="r3-estilo" onOpen={() => setSheet(s => s === 'estilo' ? null : 'estilo')} />
              )}
              <SettingRow icon={<RowIcon name="light" />} title="Luz" value={luzSummary} active={sheet === 'luz'} controls="r3-luz" onOpen={() => setSheet(s => s === 'luz' ? null : 'luz')} />
              <SettingRow icon={<RowIcon name="materials" />} title="Materiais" value={materiaisSummary} active={sheet === 'materiais'} controls="r3-materiais" disabled={!inputUrl} onOpen={() => setSheet(s => s === 'materiais' ? null : 'materiais')} />
              <SettingRow icon={<RowIcon name="output" />} title="Motor" value={motorSummary} active={sheet === 'motor'} controls="r3-motor" onOpen={() => setSheet(s => s === 'motor' ? null : 'motor')} />
            </SettingGroup>

            {!sheet && (
              <p className="spn-hint">
                A imagem define o ambiente. O que você não pedir aqui fica como está no seu modelo.
              </p>
            )}

            {/* Sempre à vista (era um <details> fechado): informação do projeto
                que a imagem não mostra bem, ou o que acrescentar (dono, 09/12).
                Entra no prompt como direção do usuário, abaixo do contrato de
                preservação (lib/prompts, refinementText). */}
            <label className="spn-field" htmlFor="r3-info">
              <span className="spn-field-label">Informações do projeto (opcional)</span>
              <textarea
                id="r3-info"
                className="spn-textarea"
                value={sceneText}
                onChange={e => setSceneText(e.target.value)}
                placeholder="Ex.: o forro é de gesso branco liso; o piso é porcelanato cinza-claro; um vaso com flores sobre a mesa."
                rows={3}
                maxLength={500}
                disabled={loading}
              />
            </label>
          </div>

          {teamStyles.length > 0 && (
            <ContextPanel open={sheet === 'estilo'} title="Estilo da equipe" onClose={() => setSheet(null)} id="r3-estilo">
              <p className="spn-hint" style={{ marginTop: 0, marginBottom: 16 }}>
                O padrão do escritório: luz, motor e texto de cena de uma vez. Você ainda pode ajustar cada um.
              </p>
              <ChoiceGroup
                label="Estilo da equipe"
                cols={2}
                value={styleId ?? 'none'}
                onChange={v => (v === 'none' ? setStyleId(null) : applyStyle(v))}
                options={[
                  ...teamStyles.map(s => ({ value: s.id, title: s.isDefault ? `${s.name} · padrão` : s.name, note: styleSummary(s) })),
                  { value: 'none', title: 'Nenhum', note: 'Ajustes à mão' },
                ]}
              />
            </ContextPanel>
          )}

          <ContextPanel open={sheet === 'luz'} title="Luz" onClose={() => setSheet(null)} id="r3-luz">
            <div className="spn-field">
              <span className="spn-field-label">Horário</span>
              <PillGroup label="Horário" options={Object.values(LIGHT_LABELS)} value={LIGHT_LABELS[light]} onChange={handleLight} />
            </div>
            <div className="spn-field">
              <span className="spn-field-label">Luminárias</span>
              <PillGroup
                label="Luminárias"
                options={Object.values(FIXTURE_LIGHT_LABELS)}
                value={FIXTURE_LIGHT_LABELS[fixtures]}
                onChange={label => setFixtures((Object.keys(FIXTURE_LIGHT_LABELS) as FixtureLights[]).find(k => FIXTURE_LIGHT_LABELS[k] === label) ?? 'preserve')}
              />
            </div>
          </ContextPanel>

          <ContextPanel open={sheet === 'materiais'} title="Materiais" onClose={() => setSheet(null)} id="r3-materiais">
            <p className="spn-hint" style={{ marginTop: 0, marginBottom: 16 }}>
              Estas são as superfícies que lemos no seu projeto. Para trocar uma delas, anexe a
              <strong> foto do produto</strong>: cor e padrão são reproduzidos só naquela superfície.
              {officeMaterials.length > 0 && <> Ou use um material do escritório.</>}
            </p>
            {!readingOk && (
              <p className="spn-hint">Não conseguimos ler as superfícies desta imagem. Você ainda pode renderizar normalmente.</p>
            )}
            {surfaces.map(s => {
              const full = uploadingSample !== null || sampleCount >= MAX_SAMPLES
              return (
                <div key={s.nome} className="spn-field" style={{ display: 'grid', gap: 10 }}>
                  <div style={S.surfaceRow}>
                    <span style={{ display: 'grid', gap: 2, minWidth: 0 }}>
                      <b style={{ fontSize: 12, fontWeight: 560 }}>{s.nome}</b>
                      <span style={S.surfaceSub}>{s.material}</span>
                    </span>
                    {samples[s.nome] ? (
                      <span style={S.chip}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={samples[s.nome]} alt={`Amostra de ${s.nome}`} style={S.thumb}
                          title={officeMaterials.find(m => m.url === samples[s.nome])?.name} />
                        <button type="button" style={S.remove} aria-label={`Remover amostra de ${s.nome}`}
                          onClick={() => setSamples(prev => { const next = { ...prev }; delete next[s.nome]; return next })}>×</button>
                      </span>
                    ) : (
                      <span style={S.chip}>
                        {officeMaterials.length > 0 && (
                          <button type="button" className="spn-pill" style={{ ...S.add, ...(full ? S.addOff : null) }}
                            disabled={full} aria-expanded={pickFor === s.nome}
                            onClick={() => setPickFor(p => (p === s.nome ? null : s.nome))}>
                            do escritório
                          </button>
                        )}
                        <label className="spn-pill" style={{ ...S.add, ...(full ? S.addOff : null) }}>
                          {uploadingSample === s.nome ? 'enviando…' : '+ amostra'}
                          <input type="file" accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }}
                            disabled={full}
                            onChange={e => { const f = e.target.files?.[0]; if (f) handleSample(s.nome, f); e.target.value = '' }} />
                        </label>
                      </span>
                    )}
                  </div>
                  {pickFor === s.nome && !samples[s.nome] && (
                    <div style={S.office} role="group" aria-label={`Materiais do escritório para ${s.nome}`}>
                      {officeMaterials.map(m => (
                        <button key={m.url} type="button" style={S.officeBtn}
                          onClick={() => { setSamples(prev => ({ ...prev, [s.nome]: m.url })); setPickFor(null) }}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={m.url} alt="" style={S.officeImg} />
                          <span style={S.officeName}>{m.name}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
            {sampleCount >= MAX_SAMPLES && <p className="spn-hint">Máximo de {MAX_SAMPLES} amostras por imagem.</p>}
          </ContextPanel>

          <ContextPanel open={sheet === 'motor'} title="Motor" onClose={() => setSheet(null)} id="r3-motor">
            <ChoiceGroup
              label="Motor"
              cols={2}
              value={engine}
              onChange={setEngine}
              options={engines.map(x => ({ value: x.id, title: `${x.name} · ${x.nodes} nodes` }))}
            />
            <div className="spn-field" style={{ marginTop: 16 }}>
              <span className="spn-field-label">Qualidade de saída</span>
              {q.uhdNodes ? (
                <PillGroup
                  label="Qualidade de saída"
                  options={[`2K · ${q.nodes} nodes`, `4K · ${q.uhdNodes} nodes`]}
                  value={effQuality === '4k' ? `4K · ${q.uhdNodes} nodes` : `2K · ${q.nodes} nodes`}
                  onChange={label => setQuality(label.startsWith('4K') ? '4k' : '2k')}
                />
              ) : (
                <p className="spn-hint" style={{ margin: 0 }}>
                  {q.name} gera em 2K. Em 4K: {engines.filter(x => x.uhdNodes).map(x => x.name).join(', ')}. Ou amplie o render depois.
                </p>
              )}
            </div>
          </ContextPanel>
        </div>

        <div className="spn-dock spn-glass spn-glass--chrome">
          {error && <div className="spn-error" role="alert" style={{ marginBottom: 10 }}>{error}</div>}
          {current && !loading ? (
            // Com o render pronto, o principal é baixar (feedback da Muda,
            // 07/12): gerar de novo e começar outro passam a ser secundários.
            <div style={S.resultDock}>
              <button type="button" className="spn-cta" onClick={downloadCurrent} disabled={upscaling !== null}>
                {shown ? `Baixar ${view} ↓` : 'Baixar render ↓'}
              </button>
              {upscaleHere && upscale && upTargets.length > 0 && (
                <div style={{ ...S.resultRow, ...(upTargets.length === 1 ? S.oneCol : null) }} role="group" aria-label="Ampliar o render">
                  {upTargets.map(t => {
                    const done = curUps[t]
                    const on = !!done && view === t
                    const f = curDims ? factorForTarget(curDims, t) : null
                    const size = done ?? (curDims && f ? resultDims(curDims, f) : null)
                    return (
                      <button key={t} type="button" className="spn-ghost"
                        style={on ? S.upOn : undefined}
                        aria-pressed={done ? on : undefined}
                        disabled={busy || !curDims}
                        title={on ? 'Voltar ao render 2K' : size ? `${px(size.width)} × ${px(size.height)} px` : undefined}
                        onClick={() => handleUpscale(t)}>
                        {upscaling === t ? `Ampliando ${t}…` : done ? (on ? `${t} ✓` : `Ver ${t}`) : `Ampliar ${t} · ${upscale.nodes} nodes`}
                      </button>
                    )
                  })}
                </div>
              )}
              <div style={S.resultRow}>
                <button type="button" className="spn-ghost" onClick={handleGenerate}
                  disabled={!inputUrl || uploadingSample !== null || upscaling !== null}>
                  Renderizar de novo · {nodes} nodes
                </button>
                <button type="button" className="spn-ghost" onClick={handleNewRender} disabled={upscaling !== null}>Novo render</button>
              </div>
            </div>
          ) : (
          <div className="spn-cost">
            <div className="spn-cost-figures">
              <div className="spn-cost-main">{nodes} nodes</div>
              {/* Sem "2 opções / 1 opção": não direcionar a escolha do motor (dono, 02/12). */}
              {(!preview || preparing) && (
                <div className="spn-cost-sub">
                  {!preview ? 'envie uma imagem para começar' : 'lendo o projeto…'}
                </div>
              )}
            </div>
            <button type="button" className="spn-cta" onClick={handleGenerate}
              disabled={loading || preparing || !inputUrl || uploadingSample !== null}>
              {loading ? 'Renderizando…' : 'Renderizar'}
            </button>
          </div>
          )}
        </div>
      </div>

      <div className="spn-glass spn-render-stage" style={S.stage} {...stageDrag}>
        {dragOver && (
          <div style={S.dropOverlay} aria-hidden>
            <b>Solte o print aqui</b>
            <span>{current ? 'troca a imagem de referência' : 'JPG, PNG ou WebP'}</span>
          </div>
        )}
        <div style={S.stageBody}>
          {guide && guideOpen && (
            <div style={S.guideSlot}>
              <Render3Guide
                phase={guidePhase}
                source={guideSource}
                nodes={nodes}
                engineName={q.name}
                hasMaterials={surfaces.length > 0}
                comparing={comparing}
                editHref={editHref}
                upscaleHref={upscaleHref}
                onUpload={() => { fileRef.current?.click(); guideEvent('onboarding_upload_opened') }}
                onOpenPanel={openPanelFromGuide}
                onCompare={() => { setComparing(v => !v); guideEvent('onboarding_compare_toggled', { original: !comparing }) }}
                onNext={(action: Render3GuideNext) => guideEvent('render_next_action', { action })}
                onDismiss={closeGuide}
                onAskNodi={guide.nodi ? askNodiFromGuide : undefined}
              />
            </div>
          )}

          <div style={S.topbar}>
            <span style={S.pageTitle}>
              {current
                ? `${compareOn ? 'PRINT × ' : ''}${outputs.length > 1 ? `OPÇÃO ${selected + 1}` : 'RENDER'}${shown ? ` · ${view}` : ''}`
                : 'REFERÊNCIA'}
            </span>
            <span style={{ display: 'flex', gap: 14 }}>
              {guide && !guideOpen && (
                <button type="button" style={S.linkBtn} onClick={() => { setGuideOpen(true); guideEvent('onboarding_guide_reopened') }}>guia</button>
              )}
              {preview && !busy && (
                <button type="button" style={S.linkBtn} onClick={() => fileRef.current?.click()}>trocar imagem</button>
              )}
              {shown && !busy && (
                <button type="button" style={S.linkBtn} onClick={() => setView(null)}>ver 2K</button>
              )}
              {current && preview && (
                <button type="button" style={S.linkBtn} aria-pressed={compareOn} onClick={toggleCompare}>
                  {compareOn ? 'fechar comparação' : 'comparar'}
                </button>
              )}
              {current && (
                <button type="button" style={S.linkBtn} onClick={downloadCurrent} disabled={upscaling !== null}>baixar ↓</button>
              )}
            </span>
          </div>

          {stageImage ? (
            <div style={S.frame}>
              {compareOn && current && preview ? (
                <CompareSlider fit="parent" aspect={compareAspect}
                  a={{ url: preview, label: 'Print' }}
                  b={{ url: shown?.url ?? current.url, label: shown ? `Render ${view}` : 'Render' }} />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={stageImage} alt={current ? `${outputs.length > 1 ? `Render, opção ${selected + 1}` : 'Render'}${shown ? ` ampliado para ${view}` : ''}` : 'Imagem de referência'} style={S.img} />
              )}
              {(loading || preparing) && (
                <div style={S.overlay} role="status">{loading ? (q.options > 1 ? `Gerando ${q.options} opções…` : 'Gerando a imagem…') : 'Lendo o projeto…'}</div>
              )}
              {upscaling && (
                <div style={S.overlay} role="status">
                  <span style={S.overlayStack}>
                    <span>Ampliando para {upscaling}… {Math.floor(upElapsed / 1000)}s</span>
                    <span style={{ fontSize: 11, opacity: 0.7 }}>costuma levar até 1 minuto</span>
                  </span>
                </div>
              )}
            </div>
          ) : (
            <button type="button" style={S.drop} onClick={() => fileRef.current?.click()}>
              <b>Envie ou arraste o print do seu modelo</b>
              <span>SketchUp, Revit, Lumion… JPG, PNG ou WebP · ou cole com Ctrl+V</span>
            </button>
          )}

          {shown && (
            <span className="spn-hint" style={{ marginTop: 0 }}>
              {px(shown.width)} × {px(shown.height)} px · {view} · {shown.format === 'jpeg' ? 'JPG' : 'PNG'}
              {shown.bytes ? ` · ${fileSize(shown.bytes)}` : ''}
            </span>
          )}

          {outputs.length > 1 && (
            <div style={S.thumbs} role="radiogroup" aria-label="Opções geradas">
              {outputs.map((o, i) => (
                <button key={o.url} type="button" role="radio" aria-checked={i === selected}
                  style={{ ...S.optionBtn, ...(i === selected ? S.optionOn : null) }}
                  disabled={upscaling !== null}
                  onClick={() => { setSelected(i); setView(null) }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={o.url} alt={`Opção ${i + 1}`} style={S.optionImg} />
                  <span>Opção {i + 1}</span>
                </button>
              ))}
            </div>
          )}

          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }}
            onChange={e => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = '' }} />
        </div>
      </div>
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  resultDock: { display: 'grid', gap: 8 },
  resultRow: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 },
  oneCol: { gridTemplateColumns: '1fr' },
  upOn: { borderColor: 'var(--color-text-primary)', color: 'var(--color-text-primary)' },
  overlayStack: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, fontVariantNumeric: 'tabular-nums' },
  panelBody: { display: 'flex', flexDirection: 'column', gap: 16 },
  topbar: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexShrink: 0 },
  pageTitle: { fontSize: 10, letterSpacing: '0.24em', textTransform: 'uppercase', color: 'var(--color-text-tertiary)', fontWeight: 600 },
  switchPill: { alignSelf: 'flex-start', fontSize: 11, padding: '5px 12px', textDecoration: 'none', whiteSpace: 'nowrap', marginTop: -6 },
  linkBtn: { fontSize: 11, color: 'var(--color-text-tertiary)', background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit' },
  guideSlot: { flex: '0 0 auto' },
  stage: { position: 'relative', minHeight: 0, borderRadius: 'var(--r-card)', overflow: 'hidden', display: 'flex', flexDirection: 'column' },
  dropOverlay: { position: 'absolute', inset: 8, zIndex: 5, pointerEvents: 'none', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, border: '1px dashed rgba(255,255,255,0.7)', borderRadius: 12, background: 'rgba(8,8,10,0.92)', backdropFilter: 'blur(6px)', color: '#fff', fontSize: 13 },
  stageBody: { flex: 1, minHeight: 0, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 14 },
  frame: { position: 'relative', flex: 1, minHeight: 280, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  img: { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: 10 },
  overlay: { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.45)', color: '#fff', fontSize: 13, borderRadius: 10 },
  drop: { flex: 1, minHeight: 280, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, border: '1px dashed var(--glass-line-strong)', borderRadius: 12, background: 'transparent', color: 'var(--color-text-secondary)', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13 },
  thumbs: { display: 'flex', gap: 10, flexShrink: 0 },
  optionBtn: { display: 'grid', gap: 4, padding: 4, borderRadius: 10, border: '1px solid var(--glass-line)', background: 'transparent', color: 'var(--color-text-secondary)', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit' },
  optionOn: { borderColor: 'var(--color-text-primary)', color: 'var(--color-text-primary)' },
  optionImg: { width: 120, height: 90, objectFit: 'cover', borderRadius: 7 },
  surfaceRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  surfaceSub: { fontSize: 11, color: 'var(--color-text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  add: { fontSize: 10, padding: '3px 9px', whiteSpace: 'nowrap', cursor: 'pointer', fontFamily: 'inherit' },
  addOff: { opacity: 0.5, cursor: 'not-allowed' },
  office: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(76px, 1fr))', gap: 8 },
  officeBtn: { display: 'grid', gap: 4, padding: 4, borderRadius: 8, border: '1px solid var(--glass-line)', background: 'transparent', color: 'var(--color-text-secondary)', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left', minWidth: 0 },
  officeImg: { width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 5 },
  officeName: { fontSize: 10, lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  chip: { display: 'inline-flex', alignItems: 'center', gap: 4 },
  thumb: { width: 26, height: 26, borderRadius: 4, objectFit: 'cover', border: '0.5px solid var(--glass-line-strong)' },
  remove: { fontSize: 13, color: 'var(--color-text-tertiary)', background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 },
}
