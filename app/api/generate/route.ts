import { debitRefusalMessage } from '@/lib/workspaces/debit-errors'
import { observeApiCall } from '@/lib/costs/observe'
import { persistentPrintUrl, refreshPrintUrl } from '@/lib/nodi/v2/uploads'
import { resolveFixtureLights } from '@/lib/ai/fixture-lights'
import { NextRequest, NextResponse, after } from 'next/server'
import { fal } from '@fal-ai/client'
import { createAdminClient } from '@/lib/supabase/admin'
import { trackServerEvent } from '@/lib/analytics/server'
import { getRequestUser } from '@/lib/auth/request-user'
import { getPayerId } from '@/lib/workspaces/context'
import { refundNodes } from '@/lib/billing/refund-nodes'
import {
  buildFidelityPrompt,
  materialSurfaceEn,
  isMaterialPreservationRequest,
  PRESERVE,
  isPreserved,
  type GenerateOptions,
  type ProjectMaterials,
  type BriefingArquitetonico,
  type FidelityLevel,
  type MaterialSampleRef,
  type ModelFacts,
} from '@/lib/prompts'
import {
  ENGINES,
  type EngineId,
  type Resolution,
  getFalEndpoint,
  getNodesCost,
  isResolution,
  isValidCombination,
} from '@/lib/engines'
import { falParamsForEngine } from '@/lib/ai/engine-params'
import { renderPromptMetadata } from '@/lib/ai/render-prompt-profile'
import { nativeUltraFromFirstAttempt } from '@/lib/ai/fidelity/render-only'
import { validateNativeEdgeMap } from '@/lib/ai/fidelity/native-edge'
import { detectClient } from '@/lib/sketchup/client-info'
import {
  DEFAULT_ORION_QUALITY,
  DEFAULT_ORION_VARIANT,
  ORION_CONFIG,
  ORION_MODELS,
  getOrionNodesCost,
  isOrionResolution,
  isRenderEngineId,
  orionSizeParam,
  orionTargetSize,
  type OrionQuality,
  type OrionVariant,
  type RenderEngineId,
} from '@/lib/orion/config'
import { canUseOrion } from '@/lib/orion/access'
import {
  generateOrionImage,
  orionProvider,
  ORION_DEFAULT_TIMEOUT_MS,
  type OrionGenerateResult,
} from '@/lib/orion/provider'
import { buildOrionCostRecord } from '@/lib/orion/pricing'
import { generateImage, uploadToStorage } from '@/lib/ai/image-provider'
import {
  getRenderFidelityConfig,
  getFidelityAttemptParams,
  depthMapConditioningEnabled,
  depthMapEndpoint,
} from '@/lib/ai/fidelity/render-only'
import {
  checkArchitecturalPreservation,
  type PreservationCheck,
} from '@/lib/spaces/preserve-validate'
import {
  computeGeometryScore,
  buildEdgeMapPng,
  type GeometryScoreBreakdown,
} from '@/lib/ai/fidelity/geometry-score'
import { fetchStorageBuffer, assertSafeFetchUrl } from '@/lib/storage/fetch'
import { nearestSupportedAspectRatio } from '@/lib/ai/aspect-ratio'
import { renderFrame, renderFrameCrop, aspectDrift, RenderFormatError } from '@/lib/ai/render-frame'
import { analyzeImage } from '@/lib/fidelity-engine'
import { GEMINI_MODEL } from '@/lib/gemini'
import { buildMaterialRegionSheet } from '@/lib/ai/fidelity/material-regions'
import { classicV2Active, classicV2Gate, type ClassicV2Gate } from '@/lib/ai/fidelity/classic-v2'
import {
  measureSurfaces, buildSurfaceLockBlock, checkSurfaces, failedSurfaces,
  type SurfaceCheck, type SurfaceMeasure,
} from '@/lib/ai/fidelity/surface-lock'
import { matchExposure, type ExposureFix } from '@/lib/render3/exposure'
import { isInternalStaff } from '@/lib/auth/privileged'
import { hasCurrentMaterialAnalysis } from '@/lib/ai/material-inventory'
import { DIRECT_UPLOAD_AREAS, downloadDirectUpload } from '@/lib/storage/direct-upload'
import { normalizeSourceImage } from '@/lib/storage/normalize-image'
import { createDisplayPreview } from '@/lib/storage/preview'
import sharp from 'sharp'

fal.config({ credentials: process.env.FAL_KEY })

// AL-9: logs verbosos (prompt proprietário, URLs de imagem do cliente, payload
// FAL) só em dev — em produção não vazam pros logs da Vercel.
const devLog = (...args: unknown[]) => {
  if (process.env.NODE_ENV !== 'production') console.log(...args)
}

// A Vercel mata a função no maxDuration. Precisa cobrir o maior FAL_TIMEOUT_MS
// abaixo com folga, senão a geração lenta morre antes da nossa race e o usuário
// recebe um 504 opaco em vez da mensagem tratada (+ refund).
// 360 s (era 300) desde 2026-09-10: com o hedge da ModelArk desligado, o
// caminho lento virou SEQUENCIAL (ark até 180 s → FAL com o que sobra), e a
// soma não cabia em 300. Decisão do dono: esperar mais de 3 min por uma imagem
// é aceitável; falhar e pagar duas vezes, não. Teto do plano Pro é maior que
// isto; o custo de função é por CPU ativa, e esperar rede é quase de graça.
export const maxDuration = 360

// Teto de latência da 1ª tentativa pra valer um retry de fidelidade
// (RENDER_FIDELITY_RETRY_MAX_ATTEMPT_MS). Acima disso — ou se ela veio do
// fallback FAL — entrega a melhor tentativa em vez de dobrar o tempo.
const RETRY_ONLY_IF_ATTEMPT_UNDER_MS = Math.max(10_000, Number(process.env.RENDER_FIDELITY_RETRY_MAX_ATTEMPT_MS) || 50_000)

// Timeout da chamada FAL por motor. Vega (Nano Banana Pro) e Quasar (Seedream 5.0 Pro)
// são modelos de alta fidelidade e passam de 90s com frequência — independente do
// tamanho da imagem, sobretudo em 4K. Pulsar (Nano Banana 2) é rápido. O cap de 90s
// era curto demais pro Vega e fazia a geração falhar com "tente uma resolução menor"
// mesmo com imagem pequena. (O resto do código usa 150s pra esse mesmo endpoint.)
// Quasar 300 s (era 180): é o orçamento TOTAL do provider na tentativa, e no
// caminho ModelArk ele é gasto em série — ark até 180 s e, se ela falhar ou
// estourar, a FAL ainda precisa de ~120 s (medido: 120–138 s neste endpoint)
// pra salvar o render em vez de devolver erro. Vega e Pulsar seguem iguais.
const FAL_TIMEOUT_MS: Record<EngineId, number> = {
  vega:   180_000,
  pulsar:  90_000,
  quasar: 300_000,
}

// Orion (piloto interno): teto próprio, ajustável sem redeploy de código.
// O orçamento da ROTA continua mandando — a chamada recebe o menor dos dois.
const ORION_TIMEOUT_MS = Math.max(30_000, Number(process.env.ORION_TIMEOUT_MS) || ORION_DEFAULT_TIMEOUT_MS)

// (falParamsForEngine mora em lib/ai/engine-params — compartilhado com o
// benchmark de fidelidade, que antes montava os params por conta própria e
// ficava desatualizado a cada troca de motor.)

/** Saída de UMA tentativa, no vocabulário comum aos dois caminhos (camada de
 *  providers dos motores públicos e o piloto Orion). */
interface AttemptOutcome {
  images:        { url: string; width: number | null; height: number | null }[]
  provider:      string
  providerModel: string
  requestId:     string | null
  fallbackUsed:  boolean
  hedgeUsed:     boolean
  latencyMs:     number
  errorMessage:  string | null
}

// Teto do briefing de visão inline (PROJECT FACTS). analyzeImage nunca lança
// (fallback interno) — o race cobre lentidão extrema sem travar a geração.
// 15 → 20 s em 03/12/2026 com a troca para o gemini-3.8-flash (Vertex global):
// 9,3–12,3 s medidos em 5 leituras reais, perto demais dos 15 s. É o mesmo teto
// do próprio analyzeImage (VISION_TIMEOUT_MS).
const BRIEFING_TIMEOUT_MS = 20_000

// Type-guard mínimo pro briefing cacheado em renders.config_snapshot (foi
// persistido por nós via parseBriefing, mas o JSONB não tem contrato de tipo).
function isBriefing(value: unknown): value is BriefingArquitetonico {
  const b = value as BriefingArquitetonico | null
  return !!b && typeof b === 'object' &&
    typeof b.tipo_projeto === 'string' &&
    Array.isArray(b.elementos_preservar)
}

// modelFacts vem de cliente (plugin SketchUp): números clampados, strings
// truncadas, chaves whitelistadas — nada além disso chega ao prompt.
function sanitizeModelFacts(raw: unknown): ModelFacts | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const src = raw as Record<string, unknown>
  const num = (v: unknown, min: number, max: number): number | undefined => {
    const n = typeof v === 'number' ? v : NaN
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : undefined
  }
  const str = (v: unknown, maxLen: number): string | undefined => {
    if (typeof v !== 'string') return undefined
    // Remove TODOS os controles/formatadores (não só \r\n): um NUL em city
    // dentro do config_snapshot jsonb derrubaria o INSERT do histórico.
    const trimmed = v.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, maxLen)
    return trimmed || undefined
  }

  const out: ModelFacts = {}
  const cam = src.camera as Record<string, unknown> | undefined
  if (cam && typeof cam === 'object') {
    const camera: NonNullable<ModelFacts['camera']> = {}
    const focal = num(cam.focalLengthMm, 8, 400)
    const fov = num(cam.fovDeg, 5, 140)
    if (focal) camera.focalLengthMm = focal
    if (fov) camera.fovDeg = fov
    if (cam.twoPoint === true) camera.twoPoint = true
    const eye = num(cam.eyeHeightM, 0.2, 12)
    if (eye !== undefined) camera.eyeHeightM = Math.round(eye * 100) / 100
    if (Object.keys(camera).length > 0) out.camera = camera
  }
  const room = src.room as Record<string, unknown> | undefined
  if (room && typeof room === 'object') {
    const r: NonNullable<ModelFacts['room']> = {}
    // Mesmas faixas do plugin (ROOM_CEILING_RANGE_M / ROOM_RAY_RANGE_M): o
    // cliente é quem mede, então o servidor não confia — reclampa.
    const ceiling = num(room.ceilingM, 1.8, 20)
    const width = num(room.widthM, 0.4, 40)
    if (ceiling !== undefined) r.ceilingM = Math.round(ceiling * 100) / 100
    if (width !== undefined) r.widthM = Math.round(width * 100) / 100
    if (Object.keys(r).length > 0) out.room = r
  }
  const mirrors = src.mirrors as Record<string, unknown> | undefined
  if (mirrors && typeof mirrors === 'object') {
    const count = num(mirrors.count, 0, 50)
    if (count !== undefined && count >= 1) {
      const glass = num(mirrors.glass, 0, count)
      out.mirrors = { count: Math.round(count), ...(glass ? { glass: Math.round(glass) } : {}) }
    }
  }
  const sun = src.sun as Record<string, unknown> | undefined
  if (sun && typeof sun === 'object') {
    const s: NonNullable<ModelFacts['sun']> = {}
    const el = num(sun.elevationDeg, -90, 90)
    const az = num(sun.azimuthDeg, 0, 360)
    if (el !== undefined) s.elevationDeg = el
    if (az !== undefined) s.azimuthDeg = az
    const time = str(sun.localTime, 8)
    const date = str(sun.date, 16)
    const city = str(sun.city, 40)
    if (time && /^\d{1,2}:\d{2}$/.test(time)) s.localTime = time
    if (date) s.date = date
    if (city) s.city = city
    if (sun.shadowsVisible === true) s.shadowsVisible = true
    if (s.elevationDeg !== undefined) out.sun = s
  }
  return out.camera || out.sun || out.mirrors || out.room ? out : undefined
}

function truncateErr(err: unknown): string {
  const msg = (err as Error)?.message ?? String(err)
  return msg.length > 200 ? msg.slice(0, 200) + '…' : msg
}

// ── Route ────────────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  // Base do orçamento de tempo do retry ladder (a Vercel mata no maxDuration).
  const routeStartedAt = Date.now()
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const admin = createAdminClient()

  // Estado pra refund: só refunda se o débito já passou.
  let debited       = false
  let nodesToCharge = 0
  let inputUrl:  string | undefined
  let outputUrl: string | undefined

  try {
    const body = await req.json()
    const {
      imageBase64,
      sourceKey,
      projectType,
      segment,
      environment,
      lighting,
      fixtureLights,
      background,
      sceneElements,
      geometryLock = 85,
      engine:     rawEngine,
      resolution: rawResolution,
      materials,
      materialRefs,
      fidelityMode  = 'strict',
      briefing,
      inputUrl:     rawProvidedInputUrl,
      fidelityLevel: requestedFidelityLevel,
      anchorUrl,
      refinementText,
      structuralBoost,
      seed: providedSeed,
      edgeMapKey,
      modelFacts: rawModelFacts,
      client: rawClient,
    } = body as {
      imageBase64?:    string
      sourceKey?:      string
      projectType?:    'exterior' | 'interior'
      segment?:        string
      environment?:    string
      lighting?:       string
      fixtureLights?:  unknown
      background?:     string
      sceneElements?:  string[]
      geometryLock?:   number
      engine?:         string
      resolution?:     string
      materials?:      ProjectMaterials
      materialRefs?:   { field?: string; url?: string }[]
      fidelityMode?:   'strict' | 'balanced'
      briefing?:       BriefingArquitetonico
      inputUrl?:       string
      fidelityLevel?:  FidelityLevel
      anchorUrl?:      string
      refinementText?: string
      /** "Corrigir drift": desloca o ladder (temp ↓ + edge map + escalada
       *  desde a 1ª tentativa). O caller NÃO deve mandar anchorUrl junto —
       *  a âncora seria o output com o próprio drift. */
      structuralBoost?: boolean
      /** Seed a reutilizar (reprodutibilidade — vem do render anterior). */
      seed?:            number
      /** Edge map NATIVO (hidden-line do plugin SketchUp) via upload direto
       *  na área render-source — substitui o edge map derivado do pixel. */
      edgeMapKey?:      string
      /** Fatos medidos do modelo 3D (câmera/sol) — sanitizados abaixo. */
      modelFacts?:      unknown
      /** Origem declarada (plugin SketchUp manda { kind: 'sketchup', version }). */
      client?:          unknown
    }
    const client = detectClient(req.headers.get('user-agent'), rawClient)
    if (client.kind !== 'unknown') console.log('[generate] client     :', client.kind, client.version ?? '')

    const providedInputUrl = typeof rawProvidedInputUrl === 'string' && rawProvidedInputUrl.startsWith('/api/media?')
      ? await refreshPrintUrl(admin, user.id, rawProvidedInputUrl)
      : rawProvidedInputUrl
    if (rawProvidedInputUrl && !providedInputUrl) {
      return NextResponse.json({ error: 'A imagem de entrada não está disponível nesta conta.' }, { status: 400 })
    }

    // Fidelidade é SEMPRE máxima. Os níveis "Equilibrado"/"Criativo" foram
    // descontinuados (deixavam a IA alucinar no projeto) — o servidor coage
    // aqui pra que nenhum cliente antigo (plugin v0.5.2 em campo, config
    // salva no perfil) consiga pedi-los. Só registra quando alguém ainda manda.
    const fidelityLevel: FidelityLevel = 'maximum'
    if (requestedFidelityLevel && requestedFidelityLevel !== 'maximum') {
      console.log('[generate] fidelity   : pedido', requestedFidelityLevel, '→ coagido pra maximum (nível descontinuado)')
    }

    // ── Validações que ficam ANTES do débito ──────────────────────────────────

    if ((!imageBase64 && !providedInputUrl && !sourceKey) || !projectType) {
      return NextResponse.json(
        { error: 'Imagem e tipo de projeto são obrigatórios' },
        { status: 400 }
      )
    }

    if (!isRenderEngineId(rawEngine)) {
      return NextResponse.json({ error: 'Engine inválida ou ausente.' }, { status: 400 })
    }
    if (!isResolution(rawResolution)) {
      return NextResponse.json({ error: 'Resolução inválida ou ausente.' }, { status: 400 })
    }
    const engine:     RenderEngineId = rawEngine
    const resolution: Resolution     = rawResolution
    const isOrion = engine === 'orion'

    // ── Orion: autorização ANTES de qualquer upload, débito ou chamada paga ──
    //
    // Vale pra TODA entrada capaz de executar Orion — browser, Bearer do
    // plugin, requisição forjada, config antiga salva no perfil ou reuso de
    // render. Variante e qualidade não são mais escolha do cliente: o
    // servidor sempre usa Flare/high (ver lib/orion/config) — nada do que o
    // cliente manda (custo, endpoint, permissão) é levado em conta.
    const orionVariant: OrionVariant = DEFAULT_ORION_VARIANT
    const orionQuality: OrionQuality = DEFAULT_ORION_QUALITY
    if (isOrion) {
      if (!(await canUseOrion({ id: user.id, email: user.email }))) {
        // 404: com a flag desligada, o motor simplesmente não existe.
        console.warn('[generate] orion recusado (flag desligada)')
        return NextResponse.json({ error: 'Engine inválida ou ausente.' }, { status: 404 })
      }
      if (!isOrionResolution(resolution)) {
        return NextResponse.json(
          { error: `Combinação inválida: ${ORION_CONFIG.name} só roda em 2K ou 4K.` },
          { status: 400 },
        )
      }
    } else if (!isValidCombination(engine, resolution)) {
      return NextResponse.json(
        { error: `Combinação inválida: ${ENGINES[engine].name} não suporta ${resolution.toUpperCase()}.` },
        { status: 400 }
      )
    }

    // Custo: Orion cobra nodes como os motores públicos (tabela em
    // lib/orion/config, decidida em 2026-09-11 a partir do custo real medido
    // contra a OpenAI). A decisão acontece AQUI, no servidor, depois da
    // autorização — o cliente nunca manda o preço.
    nodesToCharge = isOrion ? getOrionNodesCost(resolution as '2k' | '4k') : getNodesCost(engine, resolution)
    const falEndpoint = isOrion ? null : getFalEndpoint(engine)

    // ── Aquisição + normalização do input ANTES do débito ────────────────────
    //
    // sourceKey (upload direto, resolução cheia) tem precedência sobre
    // imageBase64 (legado, 2048 px do client). Ambos passam pela normalização
    // (rotação EXIF + ICC→sRGB + teto 4096 px/9 MB via Lanczos — ver
    // lib/storage/normalize-image). Falha aqui é 400 barato, sem débito.
    let sourceBuffer: Buffer | null = null
    let sourceMime: 'image/jpeg' | 'image/png' = 'image/jpeg'
    if (!providedInputUrl) {
      let rawBuffer: Buffer
      if (sourceKey) {
        const src = await downloadDirectUpload(
          admin, DIRECT_UPLOAD_AREAS['render-source'], user.id, {}, sourceKey,
        )
        if (!src.ok) return NextResponse.json({ error: src.message }, { status: src.status })
        rawBuffer = src.buffer
      } else {
        const base64Data = imageBase64!.includes(',') ? imageBase64!.split(',')[1] : imageBase64!
        rawBuffer = Buffer.from(base64Data, 'base64')
      }
      try {
        const normalized = await normalizeSourceImage(rawBuffer)
        sourceBuffer = normalized.buffer
        sourceMime   = normalized.mime
        if (normalized.transforms.length > 0) {
          console.log('[generate] normalize  :', normalized.transforms.join('+'), `→ ${normalized.width}×${normalized.height}`)
        }
      } catch {
        return NextResponse.json({ error: 'Imagem inválida ou corrompida.' }, { status: 400 })
      }
      const uploadedAt = new Date().toISOString()
      after(() => trackServerEvent(admin, {
        event: 'image_uploaded', userId: user.id, req, feature: 'renderizar', occurredAt: uploadedAt,
        props: { source: sourceKey ? 'direct_upload' : 'legacy' },
      }))
    }

    // ── Débito atômico antes da chamada Fal.ai ────────────────────────────────
    //
    // consume_nodes_v2 debita do plano primeiro, depois de Lumens FIFO. Falha
    // por exception com SQLSTATE específico — P0001 = saldo insuficiente
    // (mapeado para 402); resto vira 500.

    const { data: debitData, error: debitError } = nodesToCharge > 0
      ? await admin.rpc('consume_workspace_nodes', {
          user_id_input: user.id,
          amount:        nodesToCharge,
        })
      : { data: null, error: null }
    if (debitError) {
      console.error('[generate] consume_nodes_v2 RPC error:', debitError)
      if (debitError.code === 'P0001') {
        return NextResponse.json(
          { error: debitRefusalMessage(debitError, `Nodes insuficientes. Necessários: ${nodesToCharge}.`) },
          { status: 402 }
        )
      }
      return NextResponse.json({ error: 'Erro ao processar saldo.' }, { status: 500 })
    }
    const debit = debitData as {
      success:            boolean
      total_debited:      number
      from_plan:          number
      from_lumens:        number
      plan_balance_after: number
    } | null
    // Só marca `debited` quando o débito REALMENTE aconteceu — é essa flag que
    // libera o refund no catch. Com 0 nodes ela fica false e nenhum estorno
    // fantasma é emitido.
    debited = nodesToCharge > 0
    const generationStartedAt = new Date().toISOString()
    after(() => trackServerEvent(admin, {
      event: 'generation_started', userId: user.id, req, feature: 'renderizar', occurredAt: generationStartedAt,
      props: { engine, resolution, client: client.kind },
    }))
    if (debit && debit.from_lumens > 0) {
      console.log('[generate] débito misto:', debit.from_plan, 'plano +', debit.from_lumens, 'lumens')
    }

    // ── Geração ──────────────────────────────────────────────────────────────

    const hasAnchor = Boolean(anchorUrl)
    const options: GenerateOptions = {
      projectType,
      // O fallback do servidor era 'Residencial': um cliente antigo que não
      // mandasse segmento acabava com a cena descrita como residencial no
      // prompt. Agora o silêncio significa silêncio.
      segment:       segment       ?? PRESERVE,
      environment:   environment   ?? PRESERVE,
      lighting:      lighting      ?? '',
      fixtureLights: resolveFixtureLights(fixtureLights, sceneElements),
      background:    background    ?? 'Preservar Original',
      sceneElements: sceneElements ?? [],
      geometryLock:  Number(geometryLock),
      materials:     materials as ProjectMaterials | undefined,
      fidelityMode:  fidelityMode === 'balanced' ? 'balanced' : 'strict',
      fidelityLevel,
      briefing,
      hasAnchor,
      refinementText,
      modelFacts:    sanitizeModelFacts(rawModelFacts),
    }

    // ── Modo estrutural render_only (gate de fidelidade) ─────────────────────
    //
    // Na Máxima fidelidade o Renderizar opera em render_only: a imagem
    // original é a base obrigatória e o resultado é VALIDADO contra ela
    // (geometry score em lib/ai/fidelity/geometry-score). Score abaixo do
    // limite → retry com condicionamento reforçado (edge map, tokenização
    // ultra_high dos inputs, thinking do NB2, prompt de escalada; temperatura
    // fica fixa — ver o ladder em lib/ai/fidelity/render-only). Entrega a
    // MELHOR tentativa. RENDER_FIDELITY_GATE=0 restaura o single-shot.
    const fidelityCfg = getRenderFidelityConfig()
    const renderOnlyActive = fidelityLevel === 'maximum' && fidelityCfg.enabled

    // Refinamento explícito do usuário muda a cena de propósito — relaxa o
    // limite pra validação não brigar com o pedido.
    const minScore = refinementText?.trim()
      ? fidelityCfg.minScore * fidelityCfg.refinementRelaxFactor
      : fidelityCfg.minScore
    // Orion entrega UMA imagem final por solicitação: o ladder de retry não
    // roda (o score continua sendo calculado — é local e gratuito — só pra
    // alimentar a comparação). Isso também impede o piloto de gastar duas
    // gerações pagas por request.
    const maxAttempts = isOrion ? 1 : (renderOnlyActive ? fidelityCfg.maxAttempts : 1)

    console.log('[generate] engine     :', engine, '→', falEndpoint ?? `${orionProvider()}:${ORION_MODELS[orionVariant]}`)
    console.log('[generate] resolution :', resolution, '→', nodesToCharge, 'nodes')
    console.log('[generate] fidelity   :', `${fidelityLevel}${briefing ? ' (+briefing)' : ''}${renderOnlyActive ? ` [render_only min=${minScore.toFixed(2)} max_attempts=${maxAttempts}]` : ''}`)
    devLog('[generate] anchor     :', hasAnchor ? anchorUrl : 'none')
    devLog('[generate] refine     :', refinementText?.trim() || 'none')

    // Buffer do original (autoridade de geometria) — adquirido/normalizado
    // antes do débito; no caminho inputUrl reusado, é baixado adiante pro
    // aspecto/score.
    let originalBuffer: Buffer | null = null
    if (providedInputUrl) {
      inputUrl = providedInputUrl
      devLog('[generate] inputUrl   : reused', inputUrl)
    } else {
      originalBuffer = sourceBuffer!
      const ext = sourceMime === 'image/png' ? 'png' : 'jpg'
      // Uint8Array novo: BlobPart exige ArrayBuffer próprio (o let Buffer|null
      // alarga pra ArrayBufferLike e o File recusa).
      const imageFile  = new File([new Uint8Array(originalBuffer)], `input.${ext}`, { type: sourceMime })
      inputUrl = isOrion
        // Piloto: o input vai pro armazenamento do PRÓPRIO SpaceNode. É o que
        // deixa a rota direta da OpenAI funcionar sem FAL_KEY — os bytes saem
        // daqui pelo fetchStorageBytes (allowlist de SSRF + service_role em
        // bucket privado). O caminho fal assina a mesma URL.
        ? await uploadToStorage(originalBuffer, sourceMime, user.id, 'render-source')
        : await fal.storage.upload(imageFile)
      devLog('[generate] inputUrl   :', inputUrl)
    }

    // Anchor vai PRIMEIRO em image_urls — Gemini/NB2/Seedream extraem
    // materiais e atmosfera dela antes de processar a geometria do input.
    // Hospedagem das imagens AUXILIARES (edge map). Orion nunca passa pelo
    // fal.storage — a rota direta precisa rodar sem FAL_KEY.
    const hostAuxImage = async (buf: Buffer, mime: string, name: string): Promise<string> =>
      isOrion
        ? uploadToStorage(buf, mime, user.id, 'render-source')
        : fal.storage.upload(new File([new Uint8Array(buf)], name, { type: mime }))

    const baseImageUrls = (anchorUrl && anchorUrl !== inputUrl)
      ? [anchorUrl, inputUrl]
      : [inputUrl]

    // Rótulos de papel por imagem, paralelos a baseImageUrls. No caminho GCP
    // cada rótulo vira uma parte de texto imediatamente antes da imagem —
    // binding explícito entre o "Image #N" do prompt e os pixels certos
    // (mesma correção do Spaces em lib/spaces/references.ts). Sem isso, com a
    // âncora primeiro, o modelo tende a ancorar a GEOMETRIA na imagem mais
    // acabada — exatamente o drift que o buildAnchorBlock tenta impedir.
    const baseImageLabels: string[] = baseImageUrls.length === 2
      ? [
          'Image #1 — MATERIAL & ATMOSPHERE ANCHOR (previous render of this same project: source of materials, textures and palette only):',
          'Image #2 — GEOMETRY SOURCE (architecture, layout, camera and perspective are law):',
        ]
      : ['Image #1 — REFERENCE IMAGE (mandatory base: geometry, camera, materials and framing are law):']

    // Amostras visuais de material (Fase 3): fotos reais do produto viram
    // referências ROTULADAS por superfície — o spec deixa de ser só texto
    // livre (onde o modelo inventa veio, paginação e rejunte). Cap 4; URLs
    // validadas no allowlist (Storage próprio + CDN FAL). Índices fixos por
    // request: edge/depth map entram DEPOIS na lista, então nada desloca.
    const MATERIAL_FIELD_KEYS: ReadonlySet<string> = new Set([
      'fachada', 'piso', 'esquadrias', 'paredes', 'teto', 'marcenaria', 'bancadas', 'elementos', 'outros',
    ])
    const materialSamples: MaterialSampleRef[] = []
    const materialRefsUsed: { field: string; url: string }[] = []
    if (Array.isArray(materialRefs)) {
      const seenFields = new Set<string>()
      for (const raw of materialRefs) {
        if (materialSamples.length >= 4) break
        const field = typeof raw?.field === 'string' ? raw.field : ''
        const url   = typeof raw?.url   === 'string' ? raw.url   : ''
        if (!MATERIAL_FIELD_KEYS.has(field) || seenFields.has(field) || !url) continue
        try { assertSafeFetchUrl(url) } catch { continue }
        seenFields.add(field)
        baseImageUrls.push(url)
        const imageIndex = baseImageUrls.length
        baseImageLabels.push(
          `Image #${imageIndex} — MATERIAL SAMPLE for the ${materialSurfaceEn(field as keyof ProjectMaterials, projectType)} (reproduce this exact material on that surface only):`,
        )
        materialSamples.push({ field: field as keyof ProjectMaterials, imageIndex })
        materialRefsUsed.push({ field, url })
      }
      if (materialSamples.length > 0) {
        devLog('[generate] materialRef:', materialSamples.map(s => `${s.field}→#${s.imageIndex}`).join(' '))
      }
    }

    // Buffer do original disponível cedo: alimenta o pino de aspect ratio e,
    // no render_only, o edge map/score (que antes o buscavam sob demanda).
    // Best-effort — sem buffer, os consumidores seguem sem ele.
    if (!originalBuffer) {
      try {
        originalBuffer = await fetchStorageBuffer(inputUrl)
      } catch (bufErr) {
        console.warn('[generate] original indisponível pra aspecto (segue sem):', truncateErr(bufErr))
      }
    }
    let aspectRatio: string | null = null
    // Dimensões do original: além do pino de aspecto, dão o WxH da faixa barata
    // do Seedream (Quasar) — sem elas o Quasar segue no 'auto_2K'.
    let sourceSize: { width: number; height: number } | null = null
    if (originalBuffer) {
      try {
        const meta = await sharp(originalBuffer).metadata()
        const swapped = (meta.orientation ?? 1) >= 5
        const width = swapped ? meta.height : meta.width
        const height = swapped ? meta.width : meta.height
        aspectRatio = nearestSupportedAspectRatio(width ?? null, height ?? null)
        if (width && height) sourceSize = { width, height }
      } catch { /* sem pino — motor segue o formato do input */ }
    }
    if (!sourceSize) throw new RenderFormatError('Não foi possível ler as dimensões da imagem original. Tente enviar o arquivo novamente.')

    // Gemini accepts a finite set of canvas ratios. Explicitly frame the
    // geometry source, then remove only those margins from the delivered master.
    // Keep inputUrl/originalBuffer unchanged for history, vision and scoring.
    let sourceFrame: ReturnType<typeof renderFrame> | null = null
    if ((engine === 'vega' || engine === 'pulsar') && originalBuffer && sourceSize) {
      const oriented = await sharp(originalBuffer).rotate().png().toBuffer({ resolveWithObject: true })
      sourceSize = { width: oriented.info.width, height: oriented.info.height }
      sourceFrame = renderFrame(sourceSize.width, sourceSize.height)
      aspectRatio = sourceFrame.aspectRatio
      const framed = await sharp(oriented.data).extend({
        left: sourceFrame.left, right: sourceFrame.right,
        top: sourceFrame.top, bottom: sourceFrame.bottom,
        background: { r: 128, g: 128, b: 128, alpha: 1 },
      }).png().toBuffer()
      const framedUrl = await hostAuxImage(framed, 'image/png', 'geometry-framed.png')
      const sourceIndex = baseImageUrls.indexOf(inputUrl)
      if (sourceIndex < 0) throw new Error('Geometry source missing')
      baseImageUrls[sourceIndex] = framedUrl
      baseImageLabels[sourceIndex] += ' The gray outer margins are temporary canvas padding, not architecture. Keep their size and position; render only the source content inside them.'
    }
    devLog('[generate] aspect     :', aspectRatio ?? 'auto (sem pino)')

    // Briefing de visão (PROJECT FACTS) — religado ao Renderizar. Ordem de
    // resolução: body (caller explícito, ex. Spaces) → cache do histórico
    // (mesmo input_url já analisado nesta conta) → análise Gemini inline com
    // teto de 15s. (O antigo nível 'creative' pulava os FACTS; com a
    // fidelidade sempre máxima, o briefing entra sempre.)
    let resolvedBriefing: BriefingArquitetonico | undefined = briefing
    let briefingSource: 'body' | 'cache' | 'vision' | 'none' = briefing ? 'body' : 'none'
    if (!resolvedBriefing) {
      if (providedInputUrl) {
        const { data: cachedRender } = await admin
          .from('renders')
          .select('config_snapshot')
          .eq('user_id', user.id)
          .eq('input_url', inputUrl)
          .not('config_snapshot->briefing', 'is', null)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        const cachedBriefing = (cachedRender?.config_snapshot as { briefing?: unknown } | null)?.briefing
        if (isBriefing(cachedBriefing) && hasCurrentMaterialAnalysis(cachedBriefing)) {
          resolvedBriefing = cachedBriefing
          briefingSource = 'cache'
        }
      }
      if (!resolvedBriefing) {
        const briefingStartedAt = Date.now()
        resolvedBriefing = await Promise.race([
          analyzeImage(inputUrl),
          new Promise<undefined>(resolve => setTimeout(() => resolve(undefined), BRIEFING_TIMEOUT_MS)),
        ])
        if (resolvedBriefing) briefingSource = 'vision'
        devLog('[generate] briefing   :', briefingSource, `(${Date.now() - briefingStartedAt}ms)`)
      }
    }
    options.briefing = resolvedBriefing

    // Edge map NATIVO (plugin SketchUp): captura hidden-line da MESMA câmera,
    // validado e hospedado ANTES do ladder (1.9.0) porque o deslocamento do
    // "Corrigir automaticamente" depende de ele ter entrado na 1ª tentativa.
    // subida por upload direto — verdade geométrica de origem, superior ao
    // edge map derivado do pixel. Falha aqui NUNCA derruba a geração: cai
    // pro derivado de sempre.
    let edgeMapUrl: string | null = null
    let edgeMapNative = false
    let edgeMapNativeRejected: string | null = null
    if (renderOnlyActive && typeof edgeMapKey === 'string' && edgeMapKey) {
      try {
        // Teto de 15s: roda pós-débito dentro do orçamento de 280s — um
        // storage lento não pode comer o tempo das tentativas de geração.
        const native = await Promise.race([
          (async () => {
            const edge = await downloadDirectUpload(
              admin, DIRECT_UPLOAD_AREAS['render-source'], user.id, {}, edgeMapKey,
            )
            if (!edge.ok) {
              console.warn('[generate:fidelity] edge map nativo rejeitado (segue derivado):', edge.message)
              return null
            }
            const checked = await validateNativeEdgeMap(edge.buffer, sourceSize)
            if (!checked.ok) {
              console.warn('[generate:fidelity] edge map nativo rejeitado (segue derivado):', checked.reason)
              edgeMapNativeRejected = checked.reason
              return null
            }
            return hostAuxImage(checked.png, 'image/png', 'edge-map.png')
          })(),
          new Promise<null>(resolve => setTimeout(() => resolve(null), 15_000)),
        ])
        if (native) {
          edgeMapUrl = native
          edgeMapNative = true
          devLog('[generate:fidelity] edge map nativo em uso:', edgeMapKey)
        }
      } catch (edgeErr) {
        console.warn('[generate:fidelity] edge map nativo indisponível (segue derivado):', (edgeErr as Error).message)
      }
    }

    // Seed fixa por request: retries do ladder viram variação CONTROLADA da
    // mesma amostra (só o condicionamento muda; a tentativa 3 desloca a seed
    // de propósito — seedOffset) e o render fica reproduzível. Vale nos DOIS
    // caminhos: NB2/Pro na FAL expõem `seed` no schema (conferido 2026-08-17)
    // e o GCP recebe via gcpConfig. "Corrigir drift" reenvia a seed do render
    // anterior pra mudar SÓ o condicionamento, não a amostra.
    const generationSeed = Number.isInteger(providedSeed) && (providedSeed as number) >= 0
      ? (providedSeed as number)
      : Math.floor(Math.random() * 2_147_483_647)

    // "Corrigir drift": começa o ladder já na postura de retry — temperatura
    // baixa, edge map anexado e bloco de escalada no prompt desde o 1º shot.
    // Com o edge map NATIVO aceito, a 1ª tentativa já roda com o mapa e os
    // knobs de retry: o boost com offset 1 repetiria a tentativa 2 que o
    // servidor já reprovou (mesma seed, mesmo condicionamento). Parte da 3ª
    // (seedOffset 1) — a amostra muda, o condicionamento continua no máximo.
    const attemptOffset = structuralBoost === true && renderOnlyActive ? (edgeMapNative && !hasAnchor ? 2 : 1) : 0
    if (attemptOffset > 0) console.log('[generate] structural boost ativo (ladder deslocado', attemptOffset, ')')

    // Orçamento de tempo: retries só rodam se sobrar tempo real de geração
    // (a Vercel mata a função no maxDuration — margem pra persistência).
    const ROUTE_BUDGET_MS = (maxDuration - 20) * 1000
    const remainingMs = () => ROUTE_BUDGET_MS - (Date.now() - routeStartedAt)

    interface FidelityAttemptLog {
      attempt:        number
      provider:       string
      provider_model: string
      request_id:     string | null
      temperature:    number
      thinking_level:   string | null
      media_resolution: string | null
      seed:             number
      edge_map_used:  boolean
      edge_map_native: boolean
      fallback_used:  boolean
      hedge_used:     boolean
      duration_ms:    number
      geometry:       GeometryScoreBreakdown | null
      score_error?:   string
      /** Clássicos 2.0: medida por superfície no render, só telemetria (null = não mediu). */
      surfaces?:      { failed: number; checks: SurfaceCheck[] } | null
    }

    let depthMapUrl: string | null = null
    let finalPrompt = ''
    let best: { gen: AttemptOutcome; prompt: string; score: number | null; buffer: Buffer | null; failed: number | null } | null = null
    const attemptLogs: FidelityAttemptLog[] = []

    // Orion: dimensão EXPLÍCITA derivada do aspecto do original (nunca 'auto',
    // nunca upscale silencioso), no preset (2K/4K) escolhido. Reusa o
    // `sourceSize` que a rota já calcula pra faixa barata do Seedream. Pedido e
    // entregue vão os dois pro generation_log.
    // Cast seguro: isOrion só chega aqui depois de isOrionResolution(resolution)
    // validado lá em cima — resolution só pode ser '2k'|'4k'.
    const orionSize = orionTargetSize(
      sourceSize?.width ?? null,
      sourceSize?.height ?? null,
      isOrion ? (resolution as '2k' | '4k') : '2k',
    )
    let orionGen: OrionGenerateResult | null = null
    if (isOrion) {
      console.log(
        `[generate] orion      : ${orionProvider()} ${ORION_MODELS[orionVariant]} quality=${orionQuality} ` +
        `size=${orionSizeParam(orionSize)} (${orionSize.source})`,
      )
    }

    // Gate opcional de cor (score v2): só quando o usuário NÃO pediu mudança
    // que legitimamente altera cores — luz nova, override de material ou
    // refinamento. Nesses casos o ΔE alto é pedido, não drift.
    const materialPreservationRequested = isMaterialPreservationRequest(options, materialRefs?.length ?? 0)
    const colorGateActive =
      renderOnlyActive &&
      fidelityCfg.maxColorDelta !== null &&
      (!lighting || lighting === 'Preservar Original') &&
      materialPreservationRequested

    // Experimental local evidence on explicit correction only; never inherit a drifted render.
    // No extra model call, no extra Nodes. Material overrides/refinements keep their existing path.
    let materialRegionSheet: { imageIndex: number; surfaces: string[]; source: 'inventory' | 'original_grid' } | undefined
    if (renderOnlyActive && structuralBoost === true && !hasAnchor && materialPreservationRequested &&
        materialSamples.length === 0 &&
        process.env.RENDER_MATERIAL_REGION_CROPS !== '0' && remainingMs() > 60_000) {
      try {
        if (!originalBuffer) originalBuffer = await fetchStorageBuffer(inputUrl)
        // Missing/late vision must not remove local pixel evidence from an
        // explicit correction. A spatial grid needs no guessed material names.
        const sheet = await buildMaterialRegionSheet(originalBuffer, resolvedBriefing?.material_inventory, { allowSourceGrid: true })
        if (sheet) {
          const url = await hostAuxImage(sheet.png, 'image/png', 'original-material-regions.png')
          baseImageUrls.push(url)
          materialRegionSheet = { imageIndex: baseImageUrls.length, surfaces: sheet.surfaces, source: sheet.source }
          baseImageLabels.push(`Image #${materialRegionSheet.imageIndex} — ORIGINAL SURFACE CLOSE-UPS (numbered original pixel crops, material evidence only; not a new composition):`)
        }
      } catch {
        console.warn('[generate:fidelity] local material crops unavailable; keeping original reference')
      }
    }

    // ── Clássicos 2.0 (lib/ai/fidelity/classic-v2) ──────────────────────────
    //
    // Estrutura do 3.0 nos motores clássicos: a leitura (briefing) já localiza
    // as superfícies; aqui elas são MEDIDAS nos pixels do print (cor em hex e
    // acabamento liso/texturizado) e viram uma trava no prompt. Depois de cada
    // tentativa a mesma medida é refeita no render e só GRAVADA: no bench de
    // 03/12 ela não separou render aprovado de reprovado, então não decide nada.
    // Só em preservação pura (sem troca de material, amostra, refinamento ou
    // âncora): aí qualquer mudança de cor ou textura é drift, não pedido.
    const classicV2 = renderOnlyActive && !hasAnchor && materialPreservationRequested &&
      materialSamples.length === 0 &&
      await classicV2Active(engine, () => isInternalStaff(admin, user))
    const surfaceGate: ClassicV2Gate = classicV2 ? classicV2Gate() : 'off'
    let surfaceMeasures: SurfaceMeasure[] = []
    if (classicV2 && remainingMs() > 60_000) {
      try {
        if (!originalBuffer) originalBuffer = await fetchStorageBuffer(inputUrl)
        surfaceMeasures = await measureSurfaces(originalBuffer, resolvedBriefing?.material_inventory)
      } catch (measureErr) {
        console.warn('[generate:classic-v2] medida das superfícies indisponível (segue sem trava):', truncateErr(measureErr))
      }
    }
    const surfaceLockBlock = buildSurfaceLockBlock(surfaceMeasures)
    if (classicV2) console.log(`[generate:classic-v2] ativo · superfícies=${surfaceMeasures.length} (lisas=${surfaceMeasures.filter(m => m.flat).length}) · conferência=${surfaceGate}`)

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const ladderAttempt = attempt + attemptOffset
      const params = getFidelityAttemptParams(ladderAttempt, {
        // Edge map desde a 1ª tentativa pra CGI sem âncora (Fase 3; A/B via
        // telemetria edge_map_used). Com âncora mantém o comportamento
        // clássico — a âncora já ancora a estrutura. Um edge map NATIVO
        // presente também força edge-first: é estritamente melhor.
        edgeFromFirstAttempt: (fidelityCfg.edgeFirst || edgeMapNative) && !hasAnchor,
        // Edge nativo presente → a imagem que mais importa entra tokenizada
        // em detalhe máximo desde o 1º shot (só GCP/Vega-Pulsar; os outros
        // caminhos ignoram o knob). Opt-in: RENDER_FIDELITY_NATIVE_ULTRA=1.
        ultraFromFirstAttempt: edgeMapNative && !hasAnchor && nativeUltraFromFirstAttempt(),
      })

      // Condicionamento estrutural nos retries: lineart do original anexado
      // como imagem extra (upload único). Falha aqui NUNCA derruba a geração —
      // segue sem o edge map.
      let imageUrls = baseImageUrls
      let imageLabels = baseImageLabels
      let edgeMapImageIndex: number | null = null
      if (renderOnlyActive && params.useEdgeMap) {
        try {
          if (!originalBuffer) originalBuffer = await fetchStorageBuffer(inputUrl)
          if (!edgeMapUrl) {
            const edgePng = await buildEdgeMapPng(originalBuffer)
            edgeMapUrl = await hostAuxImage(edgePng, 'image/png', 'edge-map.png')
          }
          imageUrls = [...baseImageUrls, edgeMapUrl]
          edgeMapImageIndex = imageUrls.length
          imageLabels = [
            ...baseImageLabels,
            edgeMapNative
              ? `Image #${edgeMapImageIndex} — EXACT HIDDEN-LINE MAP from the 3D model (same camera, pixel-aligned; every line is a true geometric edge — align to it exactly, never imitate its graphic style):`
              : `Image #${edgeMapImageIndex} — STRUCTURAL CONSTRAINT MAP (edge/line map of the reference geometry; align every edge to it, never imitate its graphic style):`,
          ]
        } catch (edgeErr) {
          console.warn('[generate:fidelity] edge map indisponível (segue sem):', (edgeErr as Error).message)
        }
      }

      // Depth map (Fase 3, experimental — RENDER_FIDELITY_DEPTH_MAP=1): volumes
      // e pontos de fuga que o edge map não segura. Uma chamada FAL por request
      // (URL cacheada entre tentativas); falha NUNCA derruba a geração.
      let depthMapImageIndex: number | null = null
      // Orion fica de fora: o depth map é uma chamada FAL PAGA e auxiliar —
      // o piloto evita custo acessório e depende do FAL_KEY que a rota direta
      // não deve exigir. O generation_log registra o que foi mesmo usado.
      if (!isOrion && renderOnlyActive && depthMapConditioningEnabled() && !hasAnchor) {
        try {
          if (!depthMapUrl) {
            const depthOut = await Promise.race([
              fal.subscribe(depthMapEndpoint(), { input: { image_url: inputUrl } as unknown as never }),
              new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error('DEPTH_TIMEOUT')), 25_000),
              ),
            ])
            const d = (depthOut as { data?: { image?: { url?: string }; images?: { url?: string }[] } }).data
            depthMapUrl = d?.image?.url ?? d?.images?.[0]?.url ?? null
          }
          if (depthMapUrl) {
            imageUrls = [...imageUrls, depthMapUrl]
            depthMapImageIndex = imageUrls.length
            imageLabels = [
              ...imageLabels,
              `Image #${depthMapImageIndex} — DEPTH CONSTRAINT MAP (bright = near, dark = far; match its 3D structure, never render it):`,
            ]
          }
        } catch (depthErr) {
          console.warn('[generate:fidelity] depth map indisponível (segue sem):', (depthErr as Error).message)
        }
      }

      finalPrompt = buildFidelityPrompt(options, fidelityLevel, resolvedBriefing, {
        engine,
        canvasContract: sourceFrame
          ? `CANVAS CONTRACT: output ${sourceFrame.aspectRatio}. The GEOMETRY SOURCE has temporary gray margins (left ${sourceFrame.left}, right ${sourceFrame.right}, top ${sourceFrame.top}, bottom ${sourceFrame.bottom} pixels on a ${sourceFrame.canvasWidth}x${sourceFrame.canvasHeight} canvas). Preserve those margins and the exact source framing inside them. Do not fill the margins with architecture or expand the room. Auxiliary maps describe the source content, excluding these margins.`
          : undefined,
        attempt: ladderAttempt,
        edgeMapImageIndex,
        edgeMapNative: edgeMapNative && edgeMapImageIndex !== null,
        depthMapImageIndex,
        materialRegionSheet,
        materialSamples: materialSamples.length > 0 ? materialSamples : undefined,
      })
      if (surfaceLockBlock) finalPrompt = `${finalPrompt}\n\n${surfaceLockBlock}`
      devLog('[generate] prompt     :', finalPrompt)

      const attemptSeed = generationSeed + params.seedOffset
      const falInput = isOrion ? null : {
        prompt:     finalPrompt,
        image_urls: imageUrls,
        ...falParamsForEngine(engine, resolution, aspectRatio, sourceSize),
        // Reprodutibilidade nos DOIS caminhos: NB2/Pro na FAL expõem `seed`
        // (schema conferido 2026-08-17); Quasar (Seedream 5.0 Pro edit) não.
        ...(engine !== 'quasar' ? { seed: attemptSeed } : {}),
        // Thinking do NB2 (único motor com o knob na FAL): planejar a cena
        // antes de gerar adere melhor ao contrato de preservação. No caminho
        // GCP o provider converte em thinkingConfig.
        ...(engine === 'pulsar' && params.thinkingLevel ? { thinking_level: params.thinkingLevel } : {}),
      }
      if (falInput) devLog('[generate] FAL INPUT  :', JSON.stringify(falInput))

      // Camada única de provider (lib/ai/image-provider): GCP/Vertex primário
      // quando IMAGE_PROVIDER_PRIMARY=gcp, fallback FAL transparente. Saída GCP
      // é re-hospedada no Storage; saída FAL continua sendo a URL da CDN.
      const attemptTimeoutMs = Math.min(
        isOrion ? ORION_TIMEOUT_MS : FAL_TIMEOUT_MS[engine],
        Math.max(30_000, remainingMs() - 15_000),
      )
      let gen: AttemptOutcome
      let generatedBuffer: Buffer | null = null
      try {
        if (isOrion) {
          // Sem seed, sem thinking_level, sem resolution: nada de parâmetro de
          // Gemini/Seedream/GPT Image 2 num schema que não os tem.
          // Contrato de preservação comum, expresso no perfil GPT Image;
          // os índices continuam correspondendo à ordem real das imagens.
          orionGen = await generateOrionImage({
            observe: observeApiCall,
            variant:   orionVariant,
            quality:   orionQuality,
            size:      orionSize,
            prompt:    finalPrompt,
            imageUrls,
            timeoutMs: attemptTimeoutMs,
            context:   'generate:orion',
            deliver:   { kind: 'url', userId: user.id, area: 'renders' },
          })
          gen = {
            images:        orionGen.images,
            provider:      orionGen.provider,
            providerModel: orionGen.providerModel,
            requestId:     orionGen.requestId,
            fallbackUsed:  false,   // piloto não tem fallback entre fornecedores
            hedgeUsed:     false,   // nem corrida paralela
            latencyMs:     orionGen.latencyMs,
            errorMessage:  null,
          }
        } else {
          const raw = await generateImage({
            observe: observeApiCall,
            falEndpoint: falEndpoint!,
            falInput:    falInput!,
            imageLabels,
            timeoutMs: attemptTimeoutMs,
            context:   attempt === 1 ? 'generate' : `generate#${attempt}`,
            deliver:   { kind: 'url', userId: user.id, area: 'renders' },
            gcpConfig: {
              temperature: params.temperature,
              seed:        attemptSeed,
              ...(params.thinkingLevel   ? { thinkingLevel:   params.thinkingLevel }   : {}),
              ...(params.mediaResolution ? { mediaResolution: params.mediaResolution } : {}),
            },
          })
          gen = {
            images:        raw.images,
            provider:      raw.provider,
            providerModel: raw.providerModel,
            requestId:     raw.requestId,
            fallbackUsed:  raw.fallbackUsed,
            hedgeUsed:     raw.hedgeUsed ?? false,
            latencyMs:     raw.latencyMs,
            errorMessage:  raw.errorMessage,
          }
        }
        // A format mismatch is a failed generation, never a stretched preview.
        // Validate bytes rather than trusting optional provider metadata.
        if (sourceSize) {
          const delivered = await fetchStorageBuffer(gen.images[0].url)
          generatedBuffer = delivered
          const metadata = await sharp(delivered).metadata()
          if (!metadata.width || !metadata.height) throw new Error('Render sem dimensões válidas')
          if (sourceFrame) {
            const crop = renderFrameCrop(sourceFrame, metadata.width, metadata.height)
            const restored = await sharp(delivered).extract(crop).png().toBuffer({ resolveWithObject: true })
            const url = await uploadToStorage(restored.data, 'image/png', user.id, 'renders')
            gen.images[0] = { url, width: restored.info.width, height: restored.info.height }
            generatedBuffer = restored.data
          } else if (aspectDrift(sourceSize.width, sourceSize.height, metadata.width, metadata.height) > 0.02) {
            throw new RenderFormatError('O motor alterou o formato da imagem. Tente novamente.')
          }
        }

      } catch (genErr) {
        // Retry é best-effort: se JÁ existe imagem válida de tentativa
        // anterior, falha aqui não pode virar erro+refund pro usuário.
        if (attempt === 1 || !best) throw genErr
        console.warn(`[generate:fidelity] retry ${attempt} falhou (${truncateErr(genErr)}) — entregando a melhor tentativa anterior`)
        break
      }

      // Validação estrutural pós-geração — nunca derruba a request: falha no
      // score vira log e a imagem é entregue (comportamento legado).
      let geometry: GeometryScoreBreakdown | null = null
      let scoreError: string | undefined
      if (renderOnlyActive) {
        try {
          if (!originalBuffer) originalBuffer = await fetchStorageBuffer(inputUrl)
          generatedBuffer ??= await fetchStorageBuffer(gen.images[0].url)
          geometry = await computeGeometryScore(originalBuffer, generatedBuffer)
        } catch (scoreErr) {
          scoreError = (scoreErr as Error).message
          console.warn('[generate:fidelity] geometry score indisponível:', scoreError)
        }
      }

      // Clássicos 2.0: mesma medida do print, agora no render, região por região
      // (telemetria: não refaz nem escolhe tentativa).
      let surfaceChecks: SurfaceCheck[] | null = null
      if (surfaceMeasures.length && surfaceGate !== 'off') {
        try {
          if (!originalBuffer) originalBuffer = await fetchStorageBuffer(inputUrl)
          generatedBuffer ??= await fetchStorageBuffer(gen.images[0].url)
          surfaceChecks = await checkSurfaces(originalBuffer, generatedBuffer, surfaceMeasures)
        } catch (checkErr) {
          console.warn('[generate:classic-v2] conferência por superfície indisponível:', truncateErr(checkErr))
        }
      }
      const surfacesFailed = surfaceChecks ? failedSurfaces(surfaceChecks) : null

      attemptLogs.push({
        attempt,
        provider:       gen.provider,
        provider_model: gen.providerModel,
        request_id:     gen.requestId,
        temperature:    params.temperature,
        thinking_level:   params.thinkingLevel,
        media_resolution: params.mediaResolution,
        seed:             attemptSeed,
        edge_map_used:  edgeMapImageIndex !== null,
        edge_map_native: edgeMapNative && edgeMapImageIndex !== null,
        fallback_used:  gen.fallbackUsed,
        hedge_used:     gen.hedgeUsed,
        duration_ms:    gen.latencyMs,
        geometry,
        ...(scoreError ? { score_error: scoreError } : {}),
        ...(surfaceChecks ? { surfaces: { failed: surfacesFailed!.length, checks: surfaceChecks } } : {}),
      })
      if (surfacesFailed) {
        console.log(`[generate:classic-v2] attempt=${attempt} superfícies reprovadas=${surfacesFailed.length}/${surfaceChecks!.length}` +
          (surfacesFailed.length ? ` (${surfacesFailed.map(c => `${c.surface}:${c.issues.join('+')} ΔE=${c.deltaE}`).join('; ')})` : ''))
      }

      // Log técnico do modo: provider, modelo, parâmetros de fidelidade,
      // tentativa e geometry score (requisito de observabilidade).
      console.log(
        `[generate:fidelity] attempt=${attempt}/${maxAttempts} provider=${gen.provider} model=${gen.providerModel} ` +
        `temp=${params.temperature} thinking=${params.thinkingLevel ?? 'off'} mediaRes=${params.mediaResolution ?? 'default'} edgeMap=${edgeMapImageIndex !== null} ` +
        `score=${geometry ? geometry.score.toFixed(3) : 'n/a'}` +
        (geometry
          ? ` (recall=${geometry.edgeRecall.toFixed(3)} blockCorr=${geometry.blockCorrelation.toFixed(3)} worstBlock=${geometry.worstBlockDelta.toFixed(3)} aspectDelta=${geometry.aspectDelta.toFixed(3)} ΔEmean=${geometry.meanColorDelta.toFixed(1)} ΔEworst=${geometry.worstCellColorDelta.toFixed(1)})`
          : '') +
        ` min=${renderOnlyActive ? minScore.toFixed(2) : 'off'}` +
        (colorGateActive ? ` maxΔE=${fidelityCfg.maxColorDelta}` : '')
      )

      if (!best || (geometry?.score ?? -1) > (best.score ?? -1)) {
        best = { gen, prompt: finalPrompt, score: geometry?.score ?? null, buffer: generatedBuffer, failed: surfacesFailed?.length ?? null }
      }

      // Passa quando estrutura ≥ limite E (gate de cor ativo) a pior célula de
      // ΔE fica sob o teto — recolor localizado força retry mesmo com edges ok.
      const colorOk = !colorGateActive || geometry === null ||
        geometry.worstCellColorDelta <= (fidelityCfg.maxColorDelta ?? Infinity)
      const passed = !renderOnlyActive || geometry === null ||
        (geometry.score >= minScore && colorOk)
      if (passed) break
      if (attempt >= maxAttempts) {
        console.warn(`[generate:fidelity] score abaixo do limite após ${attempt} tentativas — entregando a melhor (score=${best.score?.toFixed(3) ?? 'n/a'})`)
        break
      }
      if (remainingMs() < 60_000) {
        console.warn('[generate:fidelity] sem orçamento de tempo pra retry — entregando a melhor tentativa')
        break
      }
      // Retry só quando a 1ª tentativa foi RÁPIDA e no provider primário.
      // Medido (30 dias): a 2ª tentativa resgata o score em ~1 de 5 casos e
      // custa +30–45 s no GCP — aceitável; mas no fallback FAL (que já vem
      // de um stall de 40–75 s) ela dobrava o render (p50 213 s) pelo mesmo
      // ~1 em 3. A promessa de fidelidade não vale um render de 3,5 min.
      if (gen.fallbackUsed || gen.latencyMs > RETRY_ONLY_IF_ATTEMPT_UNDER_MS) {
        console.warn(`[generate:fidelity] sem retry: 1ª tentativa ${gen.fallbackUsed ? 'via fallback' : 'lenta'} (${gen.latencyMs}ms) — entregando a melhor (score=${best.score?.toFixed(3) ?? 'n/a'})`)
        break
      }
    }

    // best sempre existe (≥ 1 tentativa). Entrega a de MAIOR score — não
    // necessariamente a última.
    if (!best) throw new Error('nenhuma tentativa de geração concluída')
    const gen = best.gen
    finalPrompt = best.prompt
    const fidelityScore = best.score
    const retryCount = attemptLogs.length - 1
    const generationDurationMs = attemptLogs.reduce((sum, a) => sum + a.duration_ms, 0)

    outputUrl = gen.images[0].url

    // Clássicos 2.0: correção de exposição do 3.0 (todo motor devolve o render
    // mais escuro que o print; no A/B cego do bench o dono preferiu a corrigida
    // 16×6). Só com a luz do print preservada: luz pedida (noite, entardecer)
    // não pode ser puxada de volta para a do print. Só clareia; grátis.
    let exposureFix: Pick<ExposureFix, 'gamma' | 'before' | 'after' | 'target'> | null = null
    if (classicV2 && (!lighting || lighting === 'Preservar Original')) {
      try {
        if (!originalBuffer) originalBuffer = await fetchStorageBuffer(inputUrl)
        const delivered = best.buffer ?? await fetchStorageBuffer(outputUrl)
        const fixed = await matchExposure(delivered, originalBuffer)
        exposureFix = { gamma: fixed.gamma, before: fixed.before, after: fixed.after, target: fixed.target }
        if (fixed.gamma < 0.999) {
          outputUrl = await uploadToStorage(fixed.png, 'image/png', user.id, 'renders')
          gen.images[0] = { ...gen.images[0], url: outputUrl }
          best.buffer = fixed.png
        }
      } catch (exposureErr) {
        console.warn('[generate:classic-v2] correção de exposição indisponível (entrega sem):', truncateErr(exposureErr))
      }
    }
    // Rastreabilidade: id do request no provider (requestId da fal ou
    // responseId do Vertex). Ver coluna renders.fal_request_id.
    const falRequestId = gen.requestId
    devLog('[generate] outputUrl  :', outputUrl, '| provider:', gen.provider, '| req:', falRequestId)

    // ── Auditoria semântica de preservação (Fase 3) ──────────────────────────
    //
    // Mesma checagem de visão do Spaces (checkArchitecturalPreservation):
    // volumetria, aberturas, telhado, proporções, câmera, materiais — pega o
    // que o Sobel não vê. Rodada por padrão só nos casos LIMÍTROFES (score
    // < 0.80 ou indisponível) e nas preservações com inventário de materiais;
    // RENDER_SEMANTIC_AUDIT=1 força sempre, =0 desliga. Best-effort: falha
    // vira null e nada bloqueia a entrega.
    let preservationAudit: PreservationCheck | null = null
    const auditMode = process.env.RENDER_SEMANTIC_AUDIT ?? ''
    const auditBorderline = fidelityScore === null || fidelityScore < 0.8
    // A geometry score cannot detect invented wood/stone. Check material-preserving
    // renders with a current inventory even when the edges look correct. Explicit
    // edits keep the existing audit policy; this checker has no requested-edit mask.
    const materialReviewRequired = hasCurrentMaterialAnalysis(resolvedBriefing) && materialPreservationRequested
    // Audit (vision, ~segundos) e preview (download + sharp + upload) não
    // dependem um do outro — rodam em paralelo; o preview reaproveita o
    // buffer que o geometry score já baixou (antes baixava o master de novo).
    const auditRequested = (
      renderOnlyActive && auditMode !== '0' &&
      (auditMode === '1' || auditBorderline || materialReviewRequired) &&
      remainingMs() > 20_000
    )
    const auditPromise: Promise<PreservationCheck | null> = auditRequested
      ? checkArchitecturalPreservation(inputUrl, outputUrl, 'STRICT_SOURCE_LOCK',
          { materialInventory: materialReviewRequired ? resolvedBriefing?.material_inventory : undefined }).catch((auditErr: unknown) => {
          console.warn('[generate:fidelity] audit semântico indisponível (segue sem):', truncateErr(auditErr))
          return null
        })
      : Promise.resolve(null)

    let previewUrl: string | null = null
    const previewPromise = (async () => {
      try {
        const outBuf = best.buffer ?? await fetchStorageBuffer(outputUrl)
        previewUrl = await createDisplayPreview(admin, user.id, 'renders', outBuf)
      } catch (previewErr) {
        console.warn('[generate] preview indisponível (segue sem):', truncateErr(previewErr))
      }
    })()

    // O audit fica INLINE só por até RENDER_SEMANTIC_AUDIT_INLINE_MS (4 s).
    // Medido: o Gemini 2.5 flash direto leva ~20 s saudável e 40 s+ com 503
    // de demanda, e roda em ~85% dos Vega (score < 0,8) — era ele que
    // segurava a resposta. Se não terminou a tempo, a resposta sai sem o
    // aviso semântico (o fidelityWarning do geometry score continua) e o
    // resultado é gravado depois no generation_log via after().
    const AUDIT_INLINE_MS = Math.max(0, Number(process.env.RENDER_SEMANTIC_AUDIT_INLINE_MS) || 4_000)
    let auditSettled = false
    void auditPromise.then(() => { auditSettled = true })
    preservationAudit = await Promise.race([
      auditPromise,
      new Promise<null>(resolve => setTimeout(() => resolve(null), AUDIT_INLINE_MS)),
    ])
    const auditDeferred = !auditSettled
    await previewPromise
    if (auditDeferred) console.log(`[generate:fidelity] audit semântico passou de ${AUDIT_INLINE_MS}ms — segue em background`)
    {
      if (preservationAudit) {
        console.log(
          `[generate:fidelity] audit semântico: score=${preservationAudit.score.toFixed(2)} ` +
          `preserved=${preservationAudit.preserved} warning=${preservationAudit.warning}` +
          (preservationAudit.notes ? ` notes="${preservationAudit.notes}"` : '')
        )
      }
    }

    // (Derivado de exibição — WebP ~1600px — criado acima, em paralelo com o
    // audit. Grids do Histórico deixam de baixar o master PNG por card;
    // best-effort: sem preview, a UI serve o master.)

    // ── Persistência ─────────────────────────────────────────────────────────
    //
    // Se a imagem foi gerada mas o INSERT falhou: NÃO refundamos. O usuário
    // recebeu o output e foi cobrado corretamente. Logamos pra reprocessar
    // o histórico manualmente.

    // Snapshot completo pra integração Spaces ← Renderizar.
    // Usado quando o usuário cria um Space a partir desta render
    // (alimenta DNA enriquecido + economiza re-extração de briefing).
    // Comportamento do Renderizar não muda — campo é só persistido.
    const configSnapshot = {
      projectType,
      segment:       segment       ?? null,
      environment:   environment   ?? null,
      lighting:      lighting      ?? null,
      fixtureLights: options.fixtureLights,
      background:    background    ?? null,
      sceneElements: sceneElements ?? [],
      geometryLock:  Number(geometryLock),
      fidelityMode:  fidelityMode  === 'balanced' ? 'balanced' : 'strict',
      fidelityLevel,
      materials:     materials     ?? null,
      // Amostras visuais de material usadas (field + url) — reaproveitáveis
      // pelo Spaces (kit de materiais do projeto) e pelo histórico.
      material_refs: materialRefsUsed.length > 0 ? materialRefsUsed : null,
      // Briefing resolvido (body/cache/visão) — persistido aqui vira o cache
      // das próximas gerações com o mesmo input_url.
      briefing:      resolvedBriefing ?? null,
      // Fase 2 do plugin SketchUp: telemetria do condicionamento nativo.
      edge_map_native: edgeMapNative || undefined,
      edge_map_native_rejected: edgeMapNativeRejected ?? undefined,
      // 1.9.0: origem declarada do pedido (plugin manda kind + versão).
      client:          client.kind === 'unknown' ? undefined : client,
      model_facts:     options.modelFacts ?? undefined,
      orion:           isOrion
        ? { variant: orionVariant, quality: orionQuality, provider: orionGen?.provider ?? orionProvider() }
        : undefined,
    }

    const baseRow = {
      user_id:         user.id,
      input_url:       inputUrl ? persistentPrintUrl(inputUrl, user.id) : null,
      output_url:      outputUrl,
      prompt:          finalPrompt,
      // Rótulo do histórico. "Preservar Original" não é nome de ambiente —
      // quando os dois estão preservados, o tipo de projeto é o que sobra de
      // verdadeiro para etiquetar a geração.
      ambient:         [environment, segment].find(v => !isPreserved(v)) ?? projectType,
      style:           projectType,
      lighting:        lighting ?? 'default',
      engine,
      resolution,
      nodes_charged:   nodesToCharge,
      fal_request_id:  falRequestId,
      status:          'completed',
      completed_at:    new Date().toISOString(),
      config_snapshot: configSnapshot,
    }

    // Arquivo técnico do Histórico (migration 20260701000000): duração, prompt
    // original do usuário e log da chamada ao provider. Insert resiliente —
    // se a migration ainda não tiver sido aplicada (coluna inexistente),
    // regrava só com as colunas base para nunca perder o registro.
    const extendedRow = {
      ...baseRow,
      // preview_url SÓ na extendedRow: o fallback baseRow segue funcionando
      // em banco sem a migration 20260813000000.
      preview_url:  previewUrl,
      user_prompt:  refinementText?.trim() || null,
      duration_ms:  generationDurationMs,
      retry_count:  retryCount,
      // Orion cobra nodes normalmente desde 2026-09-11 — nunca é teste
      // interno por si só. A coluna (migration 20260910120000) segue existindo
      // pra uso futuro de QA interna gratuita; nenhum motor grava true hoje.
      is_internal_test: false,
      generation_log: {
        prompt_profile: renderPromptMetadata(engine, finalPrompt),
        provider:       gen.provider,
        provider_model: gen.providerModel,
        fallback_used:  gen.fallbackUsed,
        provider_error: gen.errorMessage,
        endpoint:       falEndpoint,
        request_id:     falRequestId,
        engine,
        resolution,
        parameters: isOrion
          ? {
              model:       ORION_MODELS[orionVariant],
              variant:     orionVariant,
              quality:     orionQuality,
              size:        orionSizeParam(orionSize),
              size_source: orionSize.source,
              n:           1,
              output_format: orionGen?.outputFormat ?? 'png',
            }
          : falParamsForEngine(engine, resolution, aspectRatio, sourceSize),
        // Reprodutibilidade: seed BASE do request (os dois caminhos recebem;
        // a seed efetiva por tentativa fica em fidelity.attempts[].seed).
        seed:            generationSeed,
        structural_boost: attemptOffset > 0,
        structural_boost_offset: attemptOffset,
        aspect_ratio:    aspectRatio,
        source_frame:    sourceFrame,
        briefing_source: briefingSource,
        // Modelo que fez a leitura (só quando ela rodou agora; cache traz a do render anterior).
        briefing_model: briefingSource === 'vision' ? GEMINI_MODEL : null,
        anchor_used: hasAnchor,
        material_ref_count: materialSamples.length,
        material_region_count: materialRegionSheet?.surfaces.length ?? 0,
        material_region_source: materialRegionSheet?.source ?? null,
        image_count: baseImageUrls.length,
        duration_ms: generationDurationMs,
        nodes_charged: nodesToCharge,
        // Diagnóstico do modo estrutural render_only: limite, tentativas
        // (params + geometry score de cada) e score final da entregue.
        fidelity: renderOnlyActive
          ? {
              mode:        'render_only',
              min_score:   minScore,
              final_score: fidelityScore,
              color_gate:  colorGateActive ? fidelityCfg.maxColorDelta : null,
              attempts:    attemptLogs,
              // Auditoria de visão (volumetria/aberturas/câmera/materiais) —
              // null quando não rodou (caminho feliz ou desligada).
              semantic_audit: preservationAudit,
              semantic_audit_status: auditDeferred ? 'pending' : preservationAudit ? 'completed' : auditRequested ? 'unavailable' : 'not_requested',
            }
          : null,
        // Clássicos 2.0: o que foi medido no print, se a trava entrou, se a
        // medida no render rodou (o resultado por tentativa fica em
        // fidelity.attempts[].surfaces) e a correção de exposição.
        classic_v2: classicV2
          ? {
              gate: surfaceGate,
              lock_applied: surfaceLockBlock !== '',
              surfaces: surfaceMeasures.map(m => ({
                surface: m.surface, region: m.region, flat: m.flat,
                energy: Math.round(m.energy * 100) / 100,
                lab: m.lab.map(v => Math.round(v * 10) / 10),
                palette: m.palette.map(c => c.hex),
              })),
              delivered_failed: best.failed,
              exposure: exposureFix,
            }
          : undefined,
        // ── Piloto Orion: tudo que a comparação precisa ────────────────────
        //
        // Uma tentativa por request (sem ladder, sem fallback, sem hedge), mas
        // o array `attempts` existe pra que qualquer tentativa observável seja
        // contabilizada. Uso de token e custo saem de lib/orion/pricing —
        // dado não informado fica `null`, NUNCA 0. Nada de prompt, URL privada
        // ou chave entra aqui (AL-9).
        orion: isOrion
          ? {
              provider:        orionGen?.provider ?? orionProvider(),
              variant:         orionVariant,
              model:           orionGen?.providerModel ?? ORION_MODELS[orionVariant],
              quality_requested: orionQuality,
              quality_reported:  orionGen?.qualityReported ?? null,
              size_requested:  orionSizeParam(orionSize),
              size_source:     orionSize.source,
              size_delivered:  orionGen?.deliveredSize
                ? `${orionGen.deliveredSize.width}x${orionGen.deliveredSize.height}`
                : null,
              reference_count: orionGen?.imageCount ?? baseImageUrls.length,
              request_id:      orionGen?.requestId ?? null,
              status:          orionGen ? 'completed' : 'failed',
              duration_ms:     orionGen?.latencyMs ?? null,
              attempts:        attemptLogs.length,
              // Condicionamentos EFETIVAMENTE usados (o piloto corta o depth
              // map, que é chamada FAL paga e auxiliar).
              conditioning: {
                briefing_source: briefingSource,
                anchor_used:     hasAnchor,
                edge_map_used:   attemptLogs.some(a => a.edge_map_used),
                edge_map_native: edgeMapNative,
                depth_map_used:  false,
                material_refs:   materialSamples.length,
                semantic_audit_ran: preservationAudit !== null,
              },
              cost: orionGen
                ? buildOrionCostRecord({
                    provider: orionGen.provider,
                    variant:  orionGen.variant,
                    model:    orionGen.providerModel,
                    usage:    orionGen.usage,
                    usageRaw: orionGen.usageRaw,
                  })
                : null,
            }
          : null,
      },
    }

    const { data: previousRender } = await admin.from('renders')
      .select('id').eq('user_id', user.id).eq('status', 'completed')
      .in('style', ['interior', 'exterior']).limit(1).maybeSingle()

    let insertResult = await admin
      .from('renders')
      .insert(extendedRow)
      .select('id')
      .single()

    if (insertResult.error && (insertResult.error.code === 'PGRST204' || insertResult.error.code === '42703')) {
      console.warn('[generate] colunas de metadados ausentes — regravando com colunas base:', insertResult.error.message)
      insertResult = await admin.from('renders').insert(baseRow).select('id').single()
    }

    const renderId = insertResult.data?.id ?? null
    after(async () => {
      await trackServerEvent(admin, {
        event: 'generation_completed', userId: user.id, req, feature: 'renderizar',
        occurredAt: baseRow.completed_at,
        dedupeKey: renderId ? `render:${renderId}` : null,
        props: { engine, resolution, first_render: !previousRender, nodes: nodesToCharge },
      })
      if (!previousRender) await trackServerEvent(admin, {
        event: 'first_generation', userId: user.id, req, feature: 'renderizar',
        occurredAt: baseRow.completed_at,
        dedupeKey: `first-render:${user.id}`,
      })
    })
    if (insertResult.error) {
      console.error('[generate] DB INSERT FALHOU (imagem gerada e debitada — investigar):', {
        error:   insertResult.error,
        userId:  user.id,
        outputUrl,
      })
    }

    // Audit que não coube no inline: grava no generation_log depois da
    // resposta (a Vercel mantém a função viva pro after()). O Histórico lê
    // fidelity.semantic_audit de lá.
    if (auditDeferred && renderId) {
      const logForUpdate = extendedRow.generation_log
      after(async () => {
        try {
          const audit = await auditPromise
          if (audit) console.log(
            `[generate:fidelity] audit semântico (background): score=${audit.score.toFixed(2)} ` +
            `preserved=${audit.preserved} warning=${audit.warning}`,
          )
          const { error } = await admin
            .from('renders')
            .update({
              generation_log: {
                ...logForUpdate,
                fidelity: logForUpdate.fidelity ? { ...logForUpdate.fidelity, semantic_audit: audit, semantic_audit_status: audit ? 'completed' : 'unavailable' } : null,
              },
            })
            .eq('id', renderId)
          if (error) console.warn('[generate:fidelity] audit em background não gravou:', error.message)
        } catch (auditErr) {
          console.warn('[generate:fidelity] audit em background falhou:', truncateErr(auditErr))
        }
      })
    }

    // Saldo pós-débito da BOLSA (dono do workspace) — é dela que o débito saiu.
    const payerId = (await getPayerId(admin, user.id)) ?? user.id
    const { data: balance } = await admin
      .from('user_node_balance')
      .select('plan_balance, lumen_balance, total_balance')
      .eq('user_id', payerId)
      .single()

    return NextResponse.json({
      outputUrl,
      renderId,
      previewUrl,
      originalUrl:  inputUrl ?? null,
      // `credits` continua refletindo o saldo mensal (backward compat com
      // a UI atual em GenerateClient); novos campos detalham mensais + extras.
      credits:      balance?.plan_balance  ?? 0,
      planBalance:  balance?.plan_balance  ?? 0,
      extraBalance: balance?.lumen_balance ?? 0,
      totalBalance: balance?.total_balance ?? 0,
      nodesCharged: nodesToCharge,
      // Diagnóstico do gate render_only. fidelityWarning: score final ficou
      // abaixo do limite mesmo após retries — a UI mostra o aviso (mesmo
      // papel do preservation_warning das vistas no Spaces).
      fidelityScore,
      fidelityAttempts: attemptLogs.length,
      fidelityWarning:  renderOnlyActive && fidelityScore !== null && fidelityScore < minScore,
      // Auditoria de visão: warning quando o auditor viu desvio de projeto
      // (volumetria/aberturas/câmera/materiais) — complementa o score de bordas.
      semanticWarning:  preservationAudit?.warning ?? false,
      // Seed usada (caminho GCP) — o client reenvia no "Corrigir drift" pra
      // manter a mesma amostra e mudar só o condicionamento.
      seed:             generationSeed,
      // 1.9.0: a seed só chega ao fornecedor em Vega/Pulsar — Quasar (Seedream)
      // e Orion não têm o campo. O cliente usa isto pra não prometer lote
      // "com a mesma semente" onde ela não vale.
      seedApplied:      !isOrion && engine !== 'quasar',
      // 1.9.0: o plugin manda o mapa nativo e precisa saber se ele passou na
      // validação (senão o diário dele diz "com mapa" quando o servidor caiu
      // pro derivado). Sem provider, só o veredito.
      edgeMapNative:    edgeMapNative,
      edgeMapRejected:  edgeMapNativeRejected,
      // Orion: o resultado precisa dizer com quem foi gerado e o que saiu de
      // fato — sem tokens, custo ou prompt (isso mora no Diagnóstico técnico
      // do Histórico, atrás de isInternalStaff).
      orion: isOrion && orionGen
        ? {
            provider: orionGen.provider,
            variant:  orionGen.variant,
            quality:  orionGen.qualityReported ?? orionGen.quality,
            requestedSize: orionSizeParam(orionSize),
            deliveredSize: orionGen.deliveredSize
              ? `${orionGen.deliveredSize.width}x${orionGen.deliveredSize.height}`
              : null,
          }
        : undefined,
      // O prompt final (buildFidelityPrompt) é proprietário e o GenerateClient
      // nunca o consumia — não viaja mais na resposta.
    })

  } catch (err: unknown) {
    if (debited) after(() => trackServerEvent(admin, {
      event: 'generation_failed', userId: user.id, req, feature: 'renderizar',
    }))
    // ── Refund best-effort em qualquer falha pós-débito ───────────────────────
    if (debited && nodesToCharge > 0) {
      await refundNodes(admin, user.id, nodesToCharge, { module: 'generate', jobTable: 'renders' })
    }

    const e = err as { status?: number; body?: unknown; message?: string; isFalTimeout?: boolean }
    console.error('[generate] ERROR status:', e?.status)
    console.error('[generate] ERROR body  :', JSON.stringify(e?.body ?? e?.message ?? err))

    let userMessage = 'Erro ao gerar render. Tente novamente.'
    if (err instanceof RenderFormatError) userMessage = err.message
    else if (e?.isFalTimeout)        userMessage = 'A geração demorou mais que o esperado. Tente novamente.'
    else if (e?.status === 422) userMessage = 'Parâmetros inválidos para o motor selecionado.'
    else if (e?.status === 429) userMessage = 'Limite de requisições atingido. Aguarde alguns segundos.'

    return NextResponse.json({ error: userMessage }, { status: 500 })
  }
}
