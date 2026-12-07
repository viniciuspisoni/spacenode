import { debitRefusalMessage } from '@/lib/workspaces/debit-errors'
import { NextRequest, NextResponse } from 'next/server'
import { fal } from '@fal-ai/client'
import { getRequestUser } from '@/lib/auth/request-user'
import { createAdminClient } from '@/lib/supabase/admin'
import { DIRECT_UPLOAD_AREAS, downloadDirectUpload } from '@/lib/storage/direct-upload'
import { getPayerId } from '@/lib/workspaces/context'
import { refundNodes } from '@/lib/billing/refund-nodes'
import { APRESENTAR_TOOLS, apresentarToolNodes } from '@/lib/apresentar/config'
import { buildHumanizedPlanPrompt, type HumanizedPlanPromptInput } from '@/lib/apresentar/prompts'
import { getFalEndpoint, type EngineId, type Resolution } from '@/lib/engines'
import { canUsePlanta3 } from '@/lib/planta3/access'
import { PLANTA3_DEFAULT_ENGINE, PLANTA3_ENGINES, isPlanta3EngineId, planta3Nodes, type Planta3EngineId } from '@/lib/planta3/config'
import { runPlanta3 } from '@/lib/planta3/generate'
import { generateImage, type GenerateImageResult } from '@/lib/ai/image-provider'
import { computeGeometryScore, buildEdgeMapPng, type GeometryScoreBreakdown } from '@/lib/ai/fidelity/geometry-score'
import { getFidelityAttemptParams } from '@/lib/ai/fidelity/render-only'
import { fetchStorageBuffer } from '@/lib/storage/fetch'
import type {
  HumanizedPlanProjectType,
  HumanizedPlanStyle,
  HumanizedPlanLevel,
  HumanizedPlanOptions,
} from '@/lib/apresentar/config'

export const maxDuration = 300

fal.config({ credentials: process.env.FAL_KEY })

const FAL_TIMEOUT_MS = 90_000

// ── Gate de fidelidade da planta (envs com defaults; espelha o render_only) ──
//
//   HUMANIZED_PLAN_FIDELITY_GATE  '0' desliga validação+retry (rollback rápido)
//   HUMANIZED_PLAN_MIN_SCORE      limite do geometry score (default 0.50)
//   HUMANIZED_PLAN_MAX_ATTEMPTS   total de tentativas (default 2, cap 3)
//
// Motivação (feedback de beta — Muda, "leitura incorreta"): a planta humanizada
// saía "bem diferente" da planta técnica original. Mesmo contrato do
// render_only: paredes/aberturas/limites de ambientes são a autoridade; o gate
// mede recall de bordas do original na saída e re-tenta com temperatura menor +
// mapa de bordas anexado quando o score fica abaixo do limite.
function getPlanFidelityConfig(): { enabled: boolean; minScore: number; maxAttempts: number } {
  const rawScore    = Number(process.env.HUMANIZED_PLAN_MIN_SCORE)
  const rawAttempts = Number(process.env.HUMANIZED_PLAN_MAX_ATTEMPTS)
  return {
    enabled:     process.env.HUMANIZED_PLAN_FIDELITY_GATE !== '0',
    minScore:    Number.isFinite(rawScore) && rawScore > 0 && rawScore < 1 ? rawScore : 0.5,
    maxAttempts: Number.isFinite(rawAttempts) && rawAttempts >= 1 ? Math.min(Math.floor(rawAttempts), 3) : 2,
  }
}

// ── Apresentar · Planta Humanizada ───────────────────────────────────────────
//
// Pipeline (espelha /api/generate):
//   1. Auth
//   2. Validar payload + ler engine/resolution do config da ferramenta
//   3. Debit atômico via `consume_nodes_v2`
//   4. Upload imagem para Fal.ai
//   5. Construir prompt fiel via buildHumanizedPlanPrompt
//   6. fal.subscribe(falEndpoint, ...) com timeout race
//   7. Insert em `renders` com config_snapshot { tool, ... }
//   8. Refund best-effort em falha pós-débito
//
// Planta Humanizada 3.0 (lib/planta3): o MESMO pipeline até o débito, com
// `version: 3` no corpo. Só passa com PLANTA3_ENABLED=1 E equipe interna
// (lib/planta3/access) — para qualquer outro, pedir o 3.0 dá 404 antes de
// baixar a imagem ou cobrar. Muda depois do débito: motor do catálogo 3.0
// (`engine`), prompt 3.0 e portão de tinta no lugar do geometry score
// (lib/planta3/generate). Sem `version: 3` nada muda: o site e o plugin do
// SketchUp seguem na 2.x.
//
// Preço: a tela manda `expectedNodes` (o número que mostrou). Se não bater
// com o que esta rota vai cobrar, 409 ANTES do débito — o usuário nunca paga
// um valor diferente do que viu. Quem não manda (plugin) não é checado.

const TOOL = APRESENTAR_TOOLS.humanized_plan

// Tipos válidos vindos do client (validação defensiva)
const VALID_PROJECT_TYPES: HumanizedPlanProjectType[] = ['apartamento','casa','comercial','corporativo','paisagismo']
const VALID_STYLES:        HumanizedPlanStyle[]       = ['clean_tecnico','imobiliario_premium','editorial_minimalista','aquarelado','contemporaneo']
const VALID_LEVELS:        HumanizedPlanLevel[]       = ['leve','equilibrado','completo']

/** 2 = Planta 2.x (padrão), 3 = Planta 3.0. Qualquer outro valor vira 2. */
function parseVersion(v: unknown): 2 | 3 {
  return v === 3 || v === '3' ? 3 : 2
}

/** Inteiro positivo ou null (campo ausente/inválido não é checado). */
function parseExpectedNodes(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isInteger(n) && n > 0 ? n : null
}

const notFound = () => NextResponse.json({ error: 'Não encontrado' }, { status: 404 })

export async function POST(req: NextRequest) {
  // getRequestUser em vez do cookie puro: é o mesmo portão do /api/generate e
  // do catálogo, e é o que deixa o painel do SketchUp entrar com o token de
  // dispositivo. O site continua entrando pelo cookie, pelo mesmo caminho.
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const admin = createAdminClient()

  let debited = false
  let nodesToCharge = 0
  let version: 2 | 3 = 2
  let inputUrl: string | undefined
  let outputUrl: string | undefined

  try {
    // Duas entradas, um pipeline: o site manda multipart com o arquivo; o
    // painel do SketchUp manda JSON com `sourceKey` (a planta já subiu direto
    // pro Storage, como o /api/generate faz com a captura). Montar multipart
    // de dentro do Ruby seria escrever boundary e binário na mão.
    const isJson = (req.headers.get('content-type') || '').includes('application/json')

    let imageFile:   File   | null = null
    let projectType: string | null = null
    let style:       string | null = null
    let level:       string | null = null
    let optionsRaw:  string | null = null
    let additionalInstructionsRaw: string | null = null
    let engineRaw:   unknown = null
    let expectedNodes: number | null = null

    if (isJson) {
      const body = await req.json().catch(() => null) as Record<string, unknown> | null
      if (!body) return NextResponse.json({ error: 'Corpo inválido' }, { status: 400 })

      version       = parseVersion(body.version)
      engineRaw     = body.engine ?? null
      expectedNodes = parseExpectedNodes(body.expectedNodes)
      // Portão do 3.0 antes de baixar qualquer coisa.
      if (version === 3 && !(await canUsePlanta3(admin, user))) return notFound()

      const sourceKey = typeof body.sourceKey === 'string' ? body.sourceKey : ''
      if (!sourceKey) return NextResponse.json({ error: 'Imagem obrigatória' }, { status: 400 })

      // A mesma área do Renderizar: valida dono, tamanho e mime antes de virar
      // arquivo. Chave de outro usuário não passa.
      const src = await downloadDirectUpload(
        admin, DIRECT_UPLOAD_AREAS['render-source'], user.id, {}, sourceKey,
      )
      if (!src.ok) return NextResponse.json({ error: src.message }, { status: src.status })

      imageFile   = new File([new Uint8Array(src.buffer)], 'planta.png', { type: src.mime })
      projectType = typeof body.projectType === 'string' ? body.projectType : null
      style       = typeof body.style       === 'string' ? body.style       : null
      level       = typeof body.level       === 'string' ? body.level       : null
      optionsRaw  = body.options && typeof body.options === 'object' ? JSON.stringify(body.options) : null
      additionalInstructionsRaw = typeof body.additionalInstructions === 'string' ? body.additionalInstructions : null
    } else {
      const formData = await req.formData()
      version       = parseVersion(formData.get('version'))
      engineRaw     = formData.get('engine')
      expectedNodes = parseExpectedNodes(formData.get('expectedNodes'))
      if (version === 3 && !(await canUsePlanta3(admin, user))) return notFound()
      imageFile   = formData.get('image')       as File   | null
      projectType = formData.get('projectType') as string | null
      style       = formData.get('style')       as string | null
      level       = formData.get('level')       as string | null
      optionsRaw  = formData.get('options')     as string | null
      additionalInstructionsRaw = formData.get('additionalInstructions') as string | null
    }
    const additionalInstructions = additionalInstructionsRaw?.trim().slice(0, 400) || null

    // ── Validações ────────────────────────────────────────────────────────────
    if (!imageFile) {
      return NextResponse.json({ error: 'Imagem obrigatória' }, { status: 400 })
    }
    if (!VALID_PROJECT_TYPES.includes(projectType as HumanizedPlanProjectType)) {
      return NextResponse.json({ error: 'Tipo de projeto inválido' }, { status: 400 })
    }
    if (!VALID_STYLES.includes(style as HumanizedPlanStyle)) {
      return NextResponse.json({ error: 'Estilo inválido' }, { status: 400 })
    }
    if (!VALID_LEVELS.includes(level as HumanizedPlanLevel)) {
      return NextResponse.json({ error: 'Nível inválido' }, { status: 400 })
    }

    let options: HumanizedPlanOptions
    try {
      options = optionsRaw ? JSON.parse(optionsRaw) : {}
    } catch {
      return NextResponse.json({ error: 'Opções inválidas' }, { status: 400 })
    }

    if (!TOOL.engine || !TOOL.resolution) {
      return NextResponse.json({ error: 'Ferramenta não configurada' }, { status: 500 })
    }
    let engine3: Planta3EngineId | null = null
    if (version === 3) {
      const e = engineRaw === null || engineRaw === '' ? PLANTA3_DEFAULT_ENGINE : engineRaw
      if (!isPlanta3EngineId(e)) return NextResponse.json({ error: 'Motor inválido' }, { status: 400 })
      engine3 = e
    }
    const engine     = TOOL.engine     as EngineId
    const resolution = TOOL.resolution as Resolution
    // A mesma função que a tela usa para mostrar o preço (2.x: apresentarToolNodes;
    // 3.0: planta3Nodes). Nunca um número escrito aqui.
    nodesToCharge    = engine3 ? planta3Nodes(engine3) : apresentarToolNodes(TOOL)
    const falEndpoint = getFalEndpoint(engine)

    if (expectedNodes !== null && expectedNodes !== nodesToCharge) {
      return NextResponse.json(
        { error: `O custo desta geração mudou para ${nodesToCharge} nodes. Recarregue a página e confira antes de gerar.`, nodes: nodesToCharge },
        { status: 409 },
      )
    }

    // ── Débito atômico ────────────────────────────────────────────────────────
    const { error: debitError } = await admin.rpc('consume_workspace_nodes', {
      user_id_input: user.id,
      amount:        nodesToCharge,
    })
    if (debitError) {
      console.error('[apresentar/humanized-plan] consume_nodes_v2 error:', debitError)
      if (debitError.code === 'P0001') {
        return NextResponse.json(
          { error: debitRefusalMessage(debitError, `Nodes insuficientes. Necessários: ${nodesToCharge}.`) },
          { status: 402 }
        )
      }
      return NextResponse.json({ error: 'Erro ao processar saldo.' }, { status: 500 })
    }
    debited = true

    // ── Geração com gate de fidelidade (retry ladder) ─────────────────────────
    const promptInput = {
      projectType: projectType as HumanizedPlanProjectType,
      style:       style       as HumanizedPlanStyle,
      level:       level       as HumanizedPlanLevel,
      options,
      additionalInstructions,
    }

    if (engine3) {
      return await generatePlanta3({
        admin, userId: user.id, imageFile, engine: engine3, promptInput, nodesCharged: nodesToCharge,
      })
    }

    inputUrl = await fal.storage.upload(imageFile)
    // Buffer do original direto do upload — sem re-fetch.
    const originalBuffer = Buffer.from(await imageFile.arrayBuffer())

    console.log('[apresentar/humanized-plan] engine    :', engine, '→', falEndpoint)
    console.log('[apresentar/humanized-plan] resolution:', resolution, '→', nodesToCharge, 'nodes')
    console.log('[apresentar/humanized-plan] inputUrl  :', inputUrl)

    // Vega (nano-banana-pro/edit): resolution param 1K/2K/4K
    const resolutionMap: Record<Resolution, string> = { hd: '1K', '2k': '2K', '4k': '4K' }

    const gate = getPlanFidelityConfig()
    const maxAttempts = gate.enabled ? gate.maxAttempts : 1

    let edgeMapUrl: string | null = null
    let prompt = ''
    let best: { gen: GenerateImageResult; prompt: string; score: number | null } | null = null
    const attemptLogs: {
      attempt: number; provider: string; provider_model: string | null
      temperature: number; edge_map_used: boolean; duration_ms: number
      geometry: GeometryScoreBreakdown | null; score_error?: string
    }[] = []

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const params = getFidelityAttemptParams(attempt)

      // Condicionamento estrutural nos retries: lineart da planta original
      // anexado como imagem extra (upload único). Falha aqui NUNCA derruba a
      // geração — segue sem o edge map.
      let imageUrls = [inputUrl]
      let edgeMapImageIndex: number | null = null
      if (gate.enabled && params.useEdgeMap) {
        try {
          if (!edgeMapUrl) {
            const edgePng = await buildEdgeMapPng(originalBuffer)
            edgeMapUrl = await fal.storage.upload(new File([new Uint8Array(edgePng)], 'edge-map.png', { type: 'image/png' }))
          }
          imageUrls = [inputUrl, edgeMapUrl]
          edgeMapImageIndex = imageUrls.length
        } catch (edgeErr) {
          console.warn('[apresentar/humanized-plan] edge map indisponível (segue sem):', (edgeErr as Error).message)
        }
      }

      prompt = buildHumanizedPlanPrompt(promptInput, { attempt, edgeMapImageIndex })

      const falInput = {
        prompt,
        image_urls:    imageUrls,
        resolution:    resolutionMap[resolution],
        num_images:    1,
        output_format: 'jpeg',
      }

      // Camada única de provider (lib/ai/image-provider): GCP/Vertex primário
      // quando ligado por env, fallback FAL transparente.
      let gen: GenerateImageResult
      try {
        gen = await generateImage({
          falEndpoint,
          falInput,
          timeoutMs: FAL_TIMEOUT_MS,
          context:   attempt === 1 ? 'apresentar/humanized-plan' : `apresentar/humanized-plan#${attempt}`,
          deliver:   { kind: 'url', userId: user.id, area: 'apresentar' },
          gcpConfig: { temperature: params.temperature },
        })
      } catch (genErr) {
        // Retry é best-effort: com imagem válida de tentativa anterior, falha
        // aqui não pode virar erro+refund pro usuário.
        if (attempt === 1 || !best) throw genErr
        console.warn(`[apresentar/humanized-plan] retry ${attempt} falhou — entregando a melhor tentativa anterior`)
        break
      }
      if (!gen.images[0]?.url) {
        if (attempt === 1 || !best) throw new Error('Provider não retornou imagem')
        break
      }

      // Validação estrutural pós-geração — nunca derruba a request: falha no
      // score vira log e a imagem é entregue.
      let geometry: GeometryScoreBreakdown | null = null
      let scoreError: string | undefined
      if (gate.enabled) {
        try {
          const generatedBuffer = await fetchStorageBuffer(gen.images[0].url)
          geometry = await computeGeometryScore(originalBuffer, generatedBuffer)
        } catch (scoreErr) {
          scoreError = (scoreErr as Error).message
          console.warn('[apresentar/humanized-plan] geometry score indisponível:', scoreError)
        }
      }

      attemptLogs.push({
        attempt,
        provider:       gen.provider,
        provider_model: gen.providerModel,
        temperature:    params.temperature,
        edge_map_used:  edgeMapImageIndex !== null,
        duration_ms:    gen.latencyMs,
        geometry,
        ...(scoreError ? { score_error: scoreError } : {}),
      })

      console.log(
        `[apresentar/humanized-plan:fidelity] attempt=${attempt}/${maxAttempts} provider=${gen.provider} ` +
        `temp=${params.temperature} edgeMap=${edgeMapImageIndex !== null} ` +
        `score=${geometry ? geometry.score.toFixed(3) : 'n/a'} min=${gate.enabled ? gate.minScore.toFixed(2) : 'off'}`
      )

      if (!best || (geometry?.score ?? -1) > (best.score ?? -1)) {
        best = { gen, prompt, score: geometry?.score ?? null }
      }

      const passed = !gate.enabled || geometry === null || geometry.score >= gate.minScore
      if (passed) break
      if (attempt >= maxAttempts) {
        console.warn(`[apresentar/humanized-plan:fidelity] score abaixo do limite após ${attempt} tentativas — entregando a melhor (score=${best.score?.toFixed(3) ?? 'n/a'})`)
      }
    }

    if (!best) throw new Error('nenhuma tentativa de geração concluída')
    const gen = best.gen
    prompt = best.prompt

    outputUrl = gen.images[0]?.url
    if (!outputUrl) throw new Error('Provider não retornou imagem')
    const falRequestId = gen.requestId
    console.log('[apresentar/humanized-plan] outputUrl :', outputUrl, '| provider:', gen.provider, '| req:', falRequestId)

    // ── Persistência ──────────────────────────────────────────────────────────
    const configSnapshot = {
      tool:        TOOL.id,
      module:      'apresentar',
      projectType,
      style,
      level,
      options,
      additionalInstructions,
      generation: {
        provider:       gen.provider,
        provider_model: gen.providerModel,
        fallback_used:  gen.fallbackUsed,
        provider_error: gen.errorMessage,
        latency_ms:     gen.latencyMs,
      },
      // Observabilidade do gate de fidelidade da planta (attempts + scores).
      fidelity: {
        gate_enabled:  getPlanFidelityConfig().enabled,
        min_score:     getPlanFidelityConfig().minScore,
        final_score:   best.score,
        attempts:      attemptLogs,
      },
    }

    const insertResult = await admin
      .from('renders')
      .insert({
        user_id:         user.id,
        input_url:       inputUrl,
        output_url:      outputUrl,
        prompt,
        ambient:         'planta humanizada',
        style:           style,
        lighting:        level,
        engine,
        resolution,
        nodes_charged:   nodesToCharge,
        fal_request_id:  falRequestId,
        status:          'completed',
        completed_at:    new Date().toISOString(),
        config_snapshot: configSnapshot,
      })
      .select('id')
      .single()

    if (insertResult.error) {
      console.error('[apresentar/humanized-plan] DB INSERT falhou (imagem gerada — investigar):', {
        error: insertResult.error, userId: user.id, outputUrl,
      })
    }

    // Saldo pós-débito da BOLSA (dono do workspace) — é dela que saiu.
    const payerId = (await getPayerId(admin, user.id)) ?? user.id
    const { data: balance } = await admin
      .from('user_node_balance')
      .select('plan_balance, lumen_balance, total_balance')
      .eq('user_id', payerId)
      .single()

    return NextResponse.json({
      url:              outputUrl,
      originalUrl:      inputUrl,
      renderId:         insertResult.data?.id ?? null,
      creditsRemaining: balance?.total_balance ?? 0,
      planBalance:      balance?.plan_balance  ?? 0,
      extraBalance:     balance?.lumen_balance ?? 0,
      nodesCharged:     nodesToCharge,
      prompt,
    })

  } catch (err: unknown) {
    // ── Refund best-effort ────────────────────────────────────────────────────
    if (debited && nodesToCharge > 0) {
      await refundNodes(admin, user.id, nodesToCharge, { module: version === 3 ? 'apresentar/planta3' : 'apresentar/humanized-plan' })
    }

    const e = err as { status?: number; body?: unknown; message?: string; isFalTimeout?: boolean }
    console.error('[apresentar/humanized-plan] ERROR status:', e?.status)
    console.error('[apresentar/humanized-plan] ERROR body  :', JSON.stringify(e?.body ?? e?.message ?? err))

    let userMessage = 'Erro ao gerar planta humanizada. Tente novamente.'
    if (e?.isFalTimeout)        userMessage = 'Tempo limite excedido. Tente novamente.'
    else if (e?.status === 422) userMessage = 'Imagem ou parâmetros não aceitos pelo modelo.'
    else if (e?.status === 429) userMessage = 'Limite de requisições atingido. Aguarde alguns segundos.'

    return NextResponse.json({ error: userMessage }, { status: 500 })
  }
}

// ── Planta Humanizada 3.0 (depois do débito; erro aqui sobe para o estorno) ──

async function generatePlanta3(args: {
  admin:        ReturnType<typeof createAdminClient>
  userId:       string
  imageFile:    File
  engine:       Planta3EngineId
  promptInput:  HumanizedPlanPromptInput
  nodesCharged: number
}): Promise<NextResponse> {
  const { admin, userId, imageFile, engine, promptInput, nodesCharged } = args
  const spec = PLANTA3_ENGINES[engine]

  // Mesmo upload da 2.x: o original vai para o storage da fal (URL pública que
  // Vertex, ModelArk e fal conseguem ler) e o buffer fica para o portão.
  const inputUrl = await fal.storage.upload(imageFile)
  const originalBuffer = Buffer.from(await imageFile.arrayBuffer())

  const result = await runPlanta3({
    engine,
    inputUrl,
    originalBuffer,
    promptInput,
    userId,
    uploadPng: (png, name) => fal.storage.upload(new File([new Uint8Array(png)], name, { type: 'image/png' })),
  })
  const outputUrl = result.gen.images[0]?.url
  if (!outputUrl) throw new Error('Provider não retornou imagem')

  const generation = {
    engine,
    endpoint:       spec.falEndpoint,
    provider:       result.gen.provider,
    provider_model: result.gen.providerModel,
    fallback_used:  result.gen.fallbackUsed,
    attempts:       result.attempts.length,
    ink_score:      result.inkScore,
    est_usd:        Math.round(result.estUsd * 10_000) / 10_000,
    total_ms:       result.totalMs,
  }

  const insertResult = await admin
    .from('renders')
    .insert({
      user_id:         userId,
      input_url:       inputUrl,
      output_url:      outputUrl,
      prompt:          result.prompt,
      ambient:         'planta humanizada',
      style:           promptInput.style,
      lighting:        promptInput.level,
      engine:          spec.dbEngine,
      resolution:      '2k',
      nodes_charged:   nodesCharged,
      fal_request_id:  result.gen.requestId,
      status:          'completed',
      completed_at:    new Date().toISOString(),
      duration_ms:     result.totalMs,
      config_snapshot: {
        tool:        TOOL.id,
        module:      'apresentar',
        planta3:     true,
        engine3:     engine,
        projectType: promptInput.projectType,
        style:       promptInput.style,
        level:       promptInput.level,
        options:     promptInput.options,
        additionalInstructions: promptInput.additionalInstructions ?? null,
        generation,
        fidelity: {
          gate:         'ink',
          gate_enabled: result.gate.enabled,
          min_score:    result.gate.minScore,
          max_attempts: result.gate.maxAttempts,
          final_score:  result.inkScore,
          attempts:     result.attempts,
        },
      },
    })
    .select('id')
    .single()

  if (insertResult.error) {
    console.error('[apresentar/planta3] DB INSERT falhou (imagem gerada — investigar):', {
      error: insertResult.error, userId, outputUrl,
    })
  }

  const payerId = (await getPayerId(admin, userId)) ?? userId
  const { data: balance } = await admin
    .from('user_node_balance')
    .select('plan_balance, lumen_balance, total_balance')
    .eq('user_id', payerId)
    .single()

  return NextResponse.json({
    url:              outputUrl,
    originalUrl:      inputUrl,
    renderId:         insertResult.data?.id ?? null,
    creditsRemaining: balance?.total_balance ?? 0,
    planBalance:      balance?.plan_balance  ?? 0,
    extraBalance:     balance?.lumen_balance ?? 0,
    nodesCharged,
    version:          3,
    engine,
    prompt:           result.prompt,
    // Só equipe chega aqui (lib/planta3/access): o teste cego lê latência,
    // tentativas e custo estimado direto da resposta da rota real.
    generation: {
      ...generation,
      attemptLog: result.attempts.map(a => ({
        attempt: a.attempt, provider: a.provider, hedgeUsed: a.hedgeUsed, edgeMapUsed: a.edgeMapUsed,
        latencyMs: a.latencyMs, inkScore: a.ink?.score ?? null, usd: Math.round(a.usd * 10_000) / 10_000,
      })),
    },
  })
}
