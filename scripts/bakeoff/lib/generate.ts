// scripts/bakeoff/lib/generate.ts
//
// Uma geração do bake-off: caso × motor × seed.
//
// Espelha a PRIMEIRA tentativa do /api/generate (app/api/generate/route.ts),
// sem tocar na rota: mesmas imagens na mesma ordem, mesmos rótulos de papel,
// mapa de bordas desde o primeiro shot, mesmo construtor de prompt
// (render-model-fidelity-v1) com o perfil do motor, mesma camada de
// fornecedor. O que fica DE FORA, de propósito:
//   • débito e estorno de nodes, analytics e registro de custo no banco;
//   • upload para o Storage de produção (a saída volta como bytes);
//   • retry de fidelidade (spec §4.1: primeira tentativa crua);
//   • fallback e corrida paralela entre fornecedores (lib/env.ts);
//   • âncora, "corrigir drift", mapa nativo do plugin e Clássicos 2.0, que
//     dependem de material que não fica gravado no render.
//
// Os rótulos de imagem e o contrato de canvas são texto da rota (não são
// exportados de lib/). Estão copiados abaixo; se a rota mudar, conferir aqui.

import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import {
  buildFidelityPrompt, materialSurfaceEn, PRESERVE,
  type BriefingArquitetonico, type GenerateOptions, type MaterialSampleRef, type ModelFacts, type ProjectMaterials,
} from '@/lib/prompts'
import { falParamsForEngine } from '@/lib/ai/engine-params'
import { RENDER_PROMPT_VERSION, RENDER_PROMPT_PROFILES, promptWordCount } from '@/lib/ai/render-prompt-profile'
import { getFidelityAttemptParams } from '@/lib/ai/fidelity/render-only'
import { buildEdgeMapPng } from '@/lib/ai/fidelity/geometry-score'
import { renderFrame, renderFrameCrop, aspectDrift } from '@/lib/ai/render-frame'
import { nearestSupportedAspectRatio } from '@/lib/ai/aspect-ratio'
import { resolveFixtureLights } from '@/lib/ai/fixture-lights'
import { RENDER3_ENGINES } from '@/lib/render3/config'
import type { CostObserver } from '@/lib/costs/instrument'
import type { GenerateImageArgs } from '@/lib/ai/image-provider'
import type { EngineSpec } from '../engines'
import type { CaseSnapshot } from './cases'
import type { Budget } from './budget'
import { writeJson } from './env'

export interface GenResult {
  run: string
  caseId: string
  block: string
  kind: CaseSnapshot['kind']
  engine: string
  model: string
  seed: number
  seedApplied: boolean
  startedAt: string
  ok: boolean
  error: string | null
  errorKind: 'timeout' | 'provider' | 'input' | 'budget' | null
  provider: string | null
  providerModel: string | null
  requestId: string | null
  prompt: { source: 'rebuilt' | 'stored'; version: string | null; profile: string | null; words: number }
  imageCount: number
  edgeMapUsed: boolean
  framed: boolean
  latencyMs: number | null
  usd: number | null
  usdSource: 'provider' | 'estimate' | null
  source: { width: number; height: number } | null
  output: { file: string; width: number; height: number } | null
  /** |aspecto entregue ÷ aspecto pedido − 1|. Acima de 0,02 a produção rejeita o render. */
  formatDrift: number | null
  productionWouldReject: boolean
  deviations: string[]
}

interface InputImage { url: string; buffer: Buffer; mime: string; label: string }

const dataUrl = (buffer: Buffer, mime: string) => `data:${mime};base64,${buffer.toString('base64')}`

function costProbe(): { observe: CostObserver; usd: () => number | null } {
  let usd: number | null = null
  // Mesmo ponto de medição da produção (lib/costs/instrument), mas o valor fica
  // em memória: o observador de produção grava em api_cost_events, e o banco
  // aqui é só leitura.
  const observe: CostObserver = async (_metadata, call, measure) => {
    const value = await call()
    try {
      const measured = measure?.(value)
      if (typeof measured?.usd === 'number' && Number.isFinite(measured.usd)) usd = (usd ?? 0) + measured.usd
    } catch { /* medição nunca derruba a geração */ }
    return value
  }
  return { observe, usd: () => usd }
}

async function toBuffer(url: string): Promise<Buffer> {
  if (url.startsWith('data:')) return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
  // URL do fornecedor (CDN do fal): download direto.
  const res = await fetch(url)
  if (!res.ok) throw new Error(`download do resultado falhou (HTTP ${res.status})`)
  return Buffer.from(await res.arrayBuffer())
}

function classify(err: unknown): GenResult['errorKind'] {
  const e = err as { isFalTimeout?: boolean; code?: string; name?: string }
  if (e?.isFalTimeout || e?.code === 'timeout' || /Timeout/i.test(e?.name ?? '')) return 'timeout'
  return 'provider'
}

function optionsFromSnapshot(c: CaseSnapshot): { options: GenerateOptions; briefing: BriefingArquitetonico | undefined } {
  const snap = c.config ?? {}
  const briefing = snap.briefing && typeof snap.briefing === 'object' ? snap.briefing as BriefingArquitetonico : undefined
  const sceneElements = Array.isArray(snap.sceneElements) ? snap.sceneElements.filter((s): s is string => typeof s === 'string') : []
  const text = (v: unknown) => (typeof v === 'string' ? v : undefined)
  const options: GenerateOptions = {
    projectType:   c.projectType,
    segment:       text(snap.segment) ?? PRESERVE,
    environment:   text(snap.environment) ?? PRESERVE,
    lighting:      text(snap.lighting) ?? '',
    fixtureLights: resolveFixtureLights(snap.fixtureLights, sceneElements),
    background:    text(snap.background) ?? 'Preservar Original',
    sceneElements,
    geometryLock:  Number(snap.geometryLock ?? 85),
    materials:     snap.materials && typeof snap.materials === 'object' ? snap.materials as ProjectMaterials : undefined,
    fidelityMode:  snap.fidelityMode === 'balanced' ? 'balanced' : 'strict',
    fidelityLevel: 'maximum',
    briefing,
    hasAnchor:     false,
    refinementText: c.userPrompt ?? undefined,
    // Já sanitizado pela rota quando foi gravado.
    modelFacts:    snap.model_facts && typeof snap.model_facts === 'object' ? snap.model_facts as ModelFacts : undefined,
  }
  return { options, briefing }
}

interface BuiltRequest {
  prompt: string
  promptSource: 'rebuilt' | 'stored'
  images: InputImage[]
  params: Record<string, unknown>
  frame: ReturnType<typeof renderFrame> | null
  source: { width: number; height: number }
  edgeMapUsed: boolean
  deviations: string[]
}

export async function buildRequest(c: CaseSnapshot, engine: EngineSpec): Promise<BuiltRequest> {
  const deviations = [...c.deviations]
  const inputImage = c.images.find(i => i.role === 'input')
  if (!inputImage) throw new Error('caso sem print de entrada')
  const original = fs.readFileSync(inputImage.file)
  // Bytes locais como data: URL no Vertex (a camada baixa e manda inline de
  // qualquer jeito); URL original para quem busca a imagem por conta própria.
  const hosted = (img: { url: string; file: string; mime: string }) =>
    engine.route === 'vertex' || engine.route === 'openai' ? dataUrl(fs.readFileSync(img.file), img.mime) : img.url

  const oriented = await sharp(original).rotate().png().toBuffer({ resolveWithObject: true })
  const source = { width: oriented.info.width, height: oriented.info.height }
  const rebuilt = c.kind === 'render'
  const images: InputImage[] = []
  let frame: BuiltRequest['frame'] = null

  // #1 — o print. Família Gemini no fluxo do Renderizar: canvas de proporção
  // suportada com margem cinza temporária (rota: bloco `sourceFrame`).
  if (rebuilt && engine.frame) {
    frame = renderFrame(source.width, source.height)
    const framed = await sharp(oriented.data).extend({
      left: frame.left, right: frame.right, top: frame.top, bottom: frame.bottom,
      background: { r: 128, g: 128, b: 128, alpha: 1 },
    }).png().toBuffer()
    images.push({
      url: dataUrl(framed, 'image/png'), buffer: framed, mime: 'image/png',
      label: 'Image #1 — REFERENCE IMAGE (mandatory base: geometry, camera, materials and framing are law):' +
        ' The gray outer margins are temporary canvas padding, not architecture. Keep their size and position; render only the source content inside them.',
    })
  } else {
    images.push({
      url: hosted(inputImage), buffer: original, mime: inputImage.mime,
      label: rebuilt
        ? 'Image #1 — REFERENCE IMAGE (mandatory base: geometry, camera, materials and framing are law):'
        // Spaces: rótulos de lib/spaces/references.ts. A Planta de produção não rotula.
        : c.kind === 'vista'
          ? 'Image #1 — GEOMETRIC REFERENCE (the base image of this generation: its geometry, camera and framing are law):'
          : '',
    })
  }

  // Casos do Spaces: #2 é a imagem de identidade.
  const identity = c.images.find(i => i.role === 'identity')
  if (identity) {
    images.push({
      url: hosted(identity), buffer: fs.readFileSync(identity.file), mime: identity.mime,
      label: 'Image #2 — VISUAL IDENTITY ONLY (project materials/palette/light; NEVER copy its geometry, camera, scene or composition):',
    })
  }

  // Amostras de material, rotuladas por superfície (até 4).
  const materialSamples: MaterialSampleRef[] = []
  for (const ref of c.images.filter(i => i.role === 'material')) {
    // Reserva uma posição para o mapa de bordas: sem ele a geometria perde a âncora.
    if (images.length >= engine.maxImages - 1) {
      deviations.push(`amostra de ${ref.field} fora: ${engine.label} aceita ${engine.maxImages} imagens`)
      continue
    }
    const field = ref.field as keyof ProjectMaterials
    const imageIndex = images.length + 1
    images.push({
      url: hosted(ref), buffer: fs.readFileSync(ref.file), mime: ref.mime,
      label: `Image #${imageIndex} — MATERIAL SAMPLE for the ${materialSurfaceEn(field, c.projectType)} (reproduce this exact material on that surface only):`,
    })
    materialSamples.push({ field, imageIndex })
  }

  // Mapa de bordas derivado do print, já na 1ª tentativa (produção:
  // RENDER_FIDELITY_EDGE_FIRST, ligado por padrão quando não há âncora).
  let edgeMapImageIndex: number | null = null
  if (rebuilt && images.length < engine.maxImages) {
    const edge = await buildEdgeMapPng(original)
    edgeMapImageIndex = images.length + 1
    images.push({
      url: dataUrl(edge, 'image/png'), buffer: edge, mime: 'image/png',
      label: `Image #${edgeMapImageIndex} — STRUCTURAL CONSTRAINT MAP (edge/line map of the reference geometry; align every edge to it, never imitate its graphic style):`,
    })
  }

  let prompt: string
  if (rebuilt) {
    const { options, briefing } = optionsFromSnapshot(c)
    prompt = buildFidelityPrompt(options, 'maximum', briefing, {
      engine: engine.promptProfile,
      canvasContract: frame
        ? `CANVAS CONTRACT: output ${frame.aspectRatio}. The GEOMETRY SOURCE has temporary gray margins (left ${frame.left}, right ${frame.right}, top ${frame.top}, bottom ${frame.bottom} pixels on a ${frame.canvasWidth}x${frame.canvasHeight} canvas). Preserve those margins and the exact source framing inside them. Do not fill the margins with architecture or expand the room. Auxiliary maps describe the source content, excluding these margins.`
        : undefined,
      attempt: 1,
      edgeMapImageIndex,
      edgeMapNative: false,
      materialSamples: materialSamples.length > 0 ? materialSamples : undefined,
    })
  } else {
    if (!c.storedPrompt) throw new Error('caso sem prompt gravado')
    prompt = c.storedPrompt
  }

  const pinned = frame?.aspectRatio ?? nearestSupportedAspectRatio(source.width, source.height)
  let params: Record<string, unknown>
  switch (engine.id) {
    case 'vega':       params = falParamsForEngine('vega', '2k', pinned, source); break
    case 'quasar':     params = falParamsForEngine('quasar', '2k', null, source); break
    case 'nb3':
    case 'nb21':       params = { resolution: '2K', num_images: 1, output_format: 'png', ...(pinned ? { aspect_ratio: pinned } : {}) }; break
    case 'seedream55': params = { ...RENDER3_ENGINES.antares.params }; break
    case 'mai27':      params = { ...RENDER3_ENGINES.sirius.params }; break
    case 'gpt26':      params = { quality: 'high', n: 1, output_format: 'png' }; break
  }

  return { prompt, promptSource: rebuilt ? 'rebuilt' : 'stored', images, params, frame, source, edgeMapUsed: edgeMapImageIndex !== null, deviations }
}

export async function generateOnce(args: {
  run: string
  dir: string
  c: CaseSnapshot
  engine: EngineSpec
  seed: number
  budget: Budget
}): Promise<GenResult> {
  const { run, dir, c, engine, seed, budget } = args
  fs.mkdirSync(dir, { recursive: true })
  const base: GenResult = {
    run, caseId: c.id, block: c.block, kind: c.kind, engine: engine.id, model: engine.model,
    seed, seedApplied: false, startedAt: new Date().toISOString(),
    ok: false, error: null, errorKind: null, provider: null, providerModel: null, requestId: null,
    prompt: { source: 'rebuilt', version: null, profile: null, words: 0 },
    imageCount: 0, edgeMapUsed: false, framed: false, latencyMs: null, usd: null, usdSource: null,
    source: null, output: null, formatDrift: null, productionWouldReject: false, deviations: [...c.deviations],
  }
  const save = (r: GenResult) => { writeJson(path.join(dir, 'result.json'), r); return r }

  let req: BuiltRequest
  try {
    req = await buildRequest(c, engine)
  } catch (err) {
    return save({ ...base, error: String((err as Error).message ?? err).slice(0, 300), errorKind: 'input' })
  }
  // O prompt é proprietário e cita o projeto do cliente: fica só na pasta local.
  fs.writeFileSync(path.join(dir, 'prompt.txt'), req.prompt)
  const rebuilt = req.promptSource === 'rebuilt'
  Object.assign(base, {
    prompt: {
      source: req.promptSource,
      version: rebuilt ? RENDER_PROMPT_VERSION : null,
      profile: rebuilt ? RENDER_PROMPT_PROFILES[engine.promptProfile].id : null,
      words: promptWordCount(req.prompt),
    },
    imageCount: req.images.length, edgeMapUsed: req.edgeMapUsed, framed: req.frame !== null,
    source: req.source, deviations: req.deviations, seedApplied: engine.seed,
  } satisfies Partial<GenResult>)

  // Lança BudgetExceededError quando não cabe no teto. Sem result.json de
  // propósito: a geração nem saiu, e a próxima execução retoma daqui.
  const release = budget.reserve(engine.estUsd)

  const probe = costProbe()
  const started = Date.now()
  try {
    let raw: Buffer
    if (engine.adapter === 'openai-images') {
      const { generateOpenAiImage } = await import('../adapters/openai-images')
      const out = await generateOpenAiImage({
        model: engine.model, prompt: req.prompt,
        images: req.images.map(i => ({ buffer: i.buffer, mime: i.mime })),
        source: req.source, timeoutMs: engine.timeoutMs,
      })
      raw = out.buffer
      Object.assign(base, { provider: 'openai', providerModel: engine.model, requestId: out.requestId, usd: out.usd })
    } else {
      const ladder = getFidelityAttemptParams(1, { edgeFromFirstAttempt: true })
      const callArgs: GenerateImageArgs = {
        observe: probe.observe,
        falEndpoint: engine.falEndpoint!,
        falInput: { prompt: req.prompt, image_urls: req.images.map(i => i.url), ...req.params },
        imageLabels: req.images.map(i => i.label || null),
        timeoutMs: engine.timeoutMs,
        context: `bakeoff/${engine.id}`,
        // Bytes de volta, sem upload para o Storage de produção.
        deliver: { kind: 'dataUrl' },
        gcpConfig: {
          temperature: ladder.temperature,
          ...(engine.seed ? { seed } : {}),
          ...(ladder.mediaResolution ? { mediaResolution: ladder.mediaResolution } : {}),
        },
      }
      const result = engine.adapter === 'vertex-model-override'
        ? await (await import('../adapters/vertex-model-override')).generateWithVertexModel(engine.model, callArgs)
        : await (await import('@/lib/ai/image-provider')).generateImage(callArgs)
      const expected = engine.route === 'vertex' ? 'gcp' : engine.route
      if (result.provider !== expected) {
        throw new Error(`rota inesperada: ${result.provider}/${result.providerModel} (esperado ${expected}). Confira as chaves desta rota no .env.local.`)
      }
      raw = await toBuffer(result.images[0].url)
      Object.assign(base, { provider: result.provider, providerModel: result.providerModel, requestId: result.requestId, usd: probe.usd() })
    }
    base.latencyMs = Date.now() - started

    // Formato: a produção recorta as margens temporárias e REJEITA canvas fora
    // de 2% (RenderFormatError). Aqui o desvio é medido e a imagem fica — quem
    // julga é a avaliação; o resumo conta quantos a produção teria recusado.
    let delivered = await sharp(raw).png().toBuffer({ resolveWithObject: true })
    if (req.frame) {
      base.formatDrift = aspectDrift(req.frame.canvasWidth, req.frame.canvasHeight, delivered.info.width, delivered.info.height)
      try {
        const crop = renderFrameCrop(req.frame, delivered.info.width, delivered.info.height)
        delivered = await sharp(delivered.data).extract(crop).png().toBuffer({ resolveWithObject: true })
      } catch {
        base.productionWouldReject = true
        base.deviations = [...base.deviations, 'canvas entregue fora do formato pedido: margens não recortadas']
      }
    } else {
      base.formatDrift = aspectDrift(req.source.width, req.source.height, delivered.info.width, delivered.info.height)
      base.productionWouldReject = base.formatDrift > 0.02
    }
    const file = path.join(dir, 'out.png')
    fs.writeFileSync(file, delivered.data)
    base.output = { file, width: delivered.info.width, height: delivered.info.height }
    base.ok = true
  } catch (err) {
    base.latencyMs = Date.now() - started
    base.error = String((err as Error)?.message ?? err).slice(0, 300)
    base.errorKind = classify(err)
  } finally {
    release()
  }

  // Custo: o que o fornecedor informou; sem isso, a tabela. Falha rápida não
  // é cobrada; estouro de tempo pode ter sido, então entra pela estimativa.
  if (base.ok || base.errorKind === 'timeout') {
    const measured = base.usd
    base.usdSource = measured !== null ? 'provider' : 'estimate'
    base.usd = measured ?? engine.estUsd
    budget.record({ run, kind: 'generation', engine: engine.id, caseId: c.id, usd: base.usd, source: base.usdSource, ...(base.ok ? {} : { note: 'timeout' }) })
  } else {
    base.usd = 0
  }
  return save(base)
}
