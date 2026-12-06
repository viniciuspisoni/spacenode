// Planta Humanizada 3.0 — geração com portão geométrico. SERVER-ONLY.
//
// Chamado pela rota /api/apresentar/humanized-plan DEPOIS do débito; a rota
// estorna se isto lançar. Contrato:
//
//   tentativa 1 ─ prompt 3.0 (mesmo para os três motores) + adaptador do motor
//        │        (endpoint e params do Renderizar 3.0; o image-provider decide
//        │        Vertex / ModelArk / fal pelas envs de sempre)
//        ▼
//   portão de tinta (lib/ai/fidelity/ink-score, grátis) ─ passou? entrega
//        │ abaixo do limite
//        ▼
//   tentativa 2 ─ escalada do 2.x + mapa de bordas como imagem 2
//        ▼
//   entrega a de MAIOR ink score. Retry que falha nunca vira erro quando já
//   existe uma imagem: o usuário recebe a melhor que houver.
//
// O preço do clique (lib/planta3/config → planta3Nodes) já cobre as
// PLANTA3_PRICED_ATTEMPTS tentativas; o retry não cobra nada a mais.
//
// Por que tinta e não o geometry score do Renderizar: em planta de traço fino
// o geometry score (Sobel a 384 px) põe planta com parede faltando ACIMA de
// planta certa (tests/fidelity/ink-score.test.ts). O ink score mede estrutura
// fina e escura e o recall por região, e separa parede movida/ambiente
// removido da planta fiel. Ele NÃO vê o que foi acrescentado (mobília na
// frente de porta, parede nova fechando vão): isso fica com o prompt
// (PLANTA3_CIRCULATION) e com o olho humano no teste cego.

import { generateImage, type GenerateImageResult } from '@/lib/ai/image-provider'
import { buildEdgeMapPng } from '@/lib/ai/fidelity/geometry-score'
import { computeInkScore, type InkScoreBreakdown } from '@/lib/ai/fidelity/ink-score'
import { getFidelityAttemptParams } from '@/lib/ai/fidelity/render-only'
import { fetchStorageBuffer } from '@/lib/storage/fetch'
import type { HumanizedPlanPromptInput } from '@/lib/apresentar/prompts'
import {
  PLANTA3_DEFAULT_MIN_INK_SCORE, PLANTA3_ENGINES, PLANTA3_PRICED_ATTEMPTS, planta3AttemptUsd,
  type Planta3EngineId, type Planta3Provider,
} from './config'
import { buildPlanta3Prompt } from './prompt'

// ── Envs (com defaults; mesma convenção do gate da Planta 2.x) ──────────────
//
//   PLANTA3_FIDELITY_GATE   '0' desliga o portão e o retry (rollback rápido)
//   PLANTA3_MIN_INK_SCORE   limite do ink score (default 0,55)
//   PLANTA3_MAX_ATTEMPTS    1 ou 2 (default 2). Nunca passa do que o preço cobre.

export interface Planta3GateConfig { enabled: boolean; minScore: number; maxAttempts: number }

export function getPlanta3GateConfig(): Planta3GateConfig {
  const rawScore = Number(process.env.PLANTA3_MIN_INK_SCORE)
  const rawAttempts = Number(process.env.PLANTA3_MAX_ATTEMPTS)
  const enabled = process.env.PLANTA3_FIDELITY_GATE !== '0'
  return {
    enabled,
    minScore: Number.isFinite(rawScore) && rawScore > 0 && rawScore < 1 ? rawScore : PLANTA3_DEFAULT_MIN_INK_SCORE,
    maxAttempts: !enabled ? 1
      : Number.isFinite(rawAttempts) && rawAttempts >= 1 ? Math.min(Math.floor(rawAttempts), PLANTA3_PRICED_ATTEMPTS)
        : PLANTA3_PRICED_ATTEMPTS,
  }
}

// ── Tempo ───────────────────────────────────────────────────────────────────

/** Orçamento da geração inteira: maxDuration da rota (300 s) menos upload,
 *  score e banco. */
export const PLANTA3_TOTAL_BUDGET_MS = 270_000
/** Teto de uma tentativa (o Seedream 2K leva ~2 min na cauda; Renderizar 3.0 usa 150 s). */
export const PLANTA3_ATTEMPT_TIMEOUT_MS = 150_000
/** Abaixo disto não vale abrir o retry: ele não termina e só gasta. */
export const PLANTA3_MIN_RETRY_WINDOW_MS = 60_000

export interface Planta3Attempt {
  attempt: number
  provider: string
  providerModel: string | null
  fallbackUsed: boolean
  hedgeUsed: boolean
  edgeMapUsed: boolean
  latencyMs: number
  ink: InkScoreBreakdown | null
  inkError?: string
  /** Custo estimado da tentativa (com hedge, os dois providers contam). */
  usd: number
}

export interface Planta3Generation {
  gen: GenerateImageResult
  prompt: string
  attempts: Planta3Attempt[]
  /** Ink score da imagem entregue (null quando o original não tem traço). */
  inkScore: number | null
  gate: Planta3GateConfig
  estUsd: number
  totalMs: number
}

export interface RunPlanta3Args {
  engine: Planta3EngineId
  /** URL pública do original (imagem 1). */
  inputUrl: string
  originalBuffer: Buffer
  promptInput: HumanizedPlanPromptInput
  userId: string
  /** Hospeda o mapa de bordas (a rota passa o mesmo upload do original). */
  uploadPng: (png: Buffer, name: string) => Promise<string>
  /** Relógio injetável (teste). */
  now?: () => number
}

const asProvider = (p: string): Planta3Provider => (p === 'gcp' || p === 'ark' ? p : 'fal')

function attemptUsd(engine: Planta3EngineId, attempt: number, gen: GenerateImageResult): number {
  const winner = asProvider(gen.provider)
  let usd = planta3AttemptUsd(engine, attempt, winner)
  // Hedge: o perdedor não é cancelado e também cobra (lib/ai/image-provider).
  if (gen.hedgeUsed) usd += planta3AttemptUsd(engine, attempt, winner === 'fal' ? (engine === 'seedream55' ? 'ark' : 'gcp') : 'fal')
  return usd
}

export async function runPlanta3(args: RunPlanta3Args): Promise<Planta3Generation> {
  const now = args.now ?? Date.now
  const started = now()
  const spec = PLANTA3_ENGINES[args.engine]
  const gate = getPlanta3GateConfig()

  let edgeMapUrl: string | null = null
  let best: { gen: GenerateImageResult; prompt: string; score: number | null } | null = null
  const attempts: Planta3Attempt[] = []

  for (let attempt = 1; attempt <= gate.maxAttempts; attempt++) {
    const remaining = PLANTA3_TOTAL_BUDGET_MS - (now() - started)
    if (attempt > 1 && remaining < PLANTA3_MIN_RETRY_WINDOW_MS) {
      console.warn(`[planta3] sem tempo para a tentativa ${attempt} (${Math.round(remaining / 1000)}s) — entregando a melhor`)
      break
    }
    const params = getFidelityAttemptParams(attempt)

    // Mapa de bordas só no retry. Falha aqui nunca derruba a geração.
    let imageUrls = [args.inputUrl]
    let edgeMapImageIndex: number | null = null
    if (gate.enabled && params.useEdgeMap) {
      try {
        edgeMapUrl ??= await args.uploadPng(await buildEdgeMapPng(args.originalBuffer), 'edge-map.png')
        imageUrls = [args.inputUrl, edgeMapUrl]
        edgeMapImageIndex = 2
      } catch (err) {
        console.warn('[planta3] mapa de bordas indisponível (segue sem):', (err as Error).message)
      }
    }

    const prompt = buildPlanta3Prompt(args.promptInput, { attempt, edgeMapImageIndex })
    let gen: GenerateImageResult
    try {
      gen = await generateImage({
        falEndpoint: spec.falEndpoint,
        falInput: { prompt, image_urls: imageUrls, ...spec.params },
        timeoutMs: Math.min(PLANTA3_ATTEMPT_TIMEOUT_MS, remaining),
        context: attempt === 1 ? `planta3/${args.engine}` : `planta3/${args.engine}#${attempt}`,
        deliver: { kind: 'url', userId: args.userId, area: 'apresentar' },
        // Sem imageLabels de propósito: eles só existem no caminho Google e
        // dariam aos motores Gemini instruções que o Seedream não recebe.
        gcpConfig: { temperature: params.temperature },
      })
    } catch (err) {
      if (!best) throw err
      console.warn(`[planta3] tentativa ${attempt} falhou — entregando a melhor anterior:`, (err as Error).message)
      break
    }
    const url = gen.images[0]?.url
    if (!url) {
      if (!best) throw new Error('Provider não retornou imagem')
      break
    }

    let ink: InkScoreBreakdown | null = null
    let inkError: string | undefined
    if (gate.enabled) {
      try {
        ink = await computeInkScore(args.originalBuffer, await fetchStorageBuffer(url))
      } catch (err) {
        inkError = (err as Error).message
        console.warn('[planta3] ink score indisponível:', inkError)
      }
    }

    attempts.push({
      attempt,
      provider: gen.provider,
      providerModel: gen.providerModel,
      fallbackUsed: gen.fallbackUsed,
      hedgeUsed: !!gen.hedgeUsed,
      edgeMapUsed: edgeMapImageIndex !== null,
      latencyMs: gen.latencyMs,
      ink,
      ...(inkError ? { inkError } : {}),
      usd: attemptUsd(args.engine, attempt, gen),
    })
    console.log(`[planta3] ${args.engine} tentativa ${attempt}/${gate.maxAttempts} provider=${gen.provider} ` +
      `ink=${ink ? ink.score.toFixed(3) : 'n/a'} min=${gate.enabled ? gate.minScore.toFixed(2) : 'off'} ${gen.latencyMs}ms`)

    const score = ink?.score ?? null
    if (!best || (score ?? -1) > (best.score ?? -1)) best = { gen, prompt, score }
    // Sem score (original sem traço, ou falha na medida) não há base para
    // retry: o portão não reprova o que não consegue medir.
    if (!gate.enabled || score === null || score >= gate.minScore) break
  }

  if (!best) throw new Error('nenhuma tentativa de geração concluída')
  return {
    gen: best.gen,
    prompt: best.prompt,
    attempts,
    inkScore: best.score,
    gate,
    estUsd: attempts.reduce((sum, a) => sum + a.usd, 0),
    totalMs: now() - started,
  }
}
