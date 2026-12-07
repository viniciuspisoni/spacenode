// ── Nodi V4 — executor compartilhado (server-only) ───────────────────────────
//
// A execução de uma intent vive aqui, usada por DOIS caminhos:
// /api/nodi/v3/execute (confirmação manual) e o autopiloto do chat (auto-
// aprovada dentro dos limites). Sempre a MESMA mecânica: chamada server-side
// à rota do próprio módulo com os cookies do usuário — débito/estorno/
// histórico do pipeline existente, nunca um caminho paralelo de cobrança.
//
//   render   → /api/generate  (Renderizar clássico)
//   render3  → /api/render3   (Renderizar 3.0; uma imagem por variante do motor)
//   upscale3 → /api/upscale3  (Ampliar 3.0)
//
// No 3.0 a imagem de partida é copiada antes para a área que a rota aceita
// (lib/nodi/v3/sources). Falha nessa cópia = nada cobrado, a rota nem é chamada.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { ExecIntent, Render3Intent, RenderIntent, Upscale3Intent } from '../v3/intents'
import { stageRender3Source, stageUpscale3Source } from '../v3/sources'
import { signStorageUrls } from '@/lib/storage/signed'

export interface ExecutionOutput {
  url: string
  renderId: string | null
}

export interface ExecutionResult {
  ok: boolean
  /** Primeira imagem (compatível com o painel antigo). */
  outputUrl?: string
  renderId?: string | null
  /** Todas as imagens entregues (motor 3.0 com mais de uma variante entrega mais de uma). */
  outputs?: ExecutionOutput[]
  /** Nodes efetivamente debitados (estorno parcial já descontado), quando a rota informa. */
  nodesCharged?: number
  error?: string
  status?: number
}

export interface ExecutionEnv {
  origin: string
  cookie: string
  admin: SupabaseClient
}

const NOT_CHARGED = 'Não consegui preparar a imagem para gerar agora. Nada foi debitado.'
const UNREACHABLE = 'Não consegui falar com o gerador agora. Nada foi debitado.'

type Payload = Record<string, unknown> | null

async function postJson(env: ExecutionEnv, path: string, body: unknown): Promise<{ res: Response; payload: Payload } | null> {
  const res = await fetch(`${env.origin}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: env.cookie },
    body: JSON.stringify(body),
  }).catch(() => null)
  if (!res) return null
  const payload = await res.json().catch(() => null) as Payload
  return { res, payload }
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

function failure(res: Response, payload: Payload, fallback: string): ExecutionResult {
  return {
    ok: false,
    error: str(payload?.message) ?? str(payload?.error) ?? fallback,
    status: res.status >= 400 && res.status < 500 ? res.status : 502,
  }
}

/** URLs para o painel (assinadas quando o bucket for privado; no-op hoje). */
async function delivered(env: ExecutionEnv, outputs: ExecutionOutput[], nodesCharged?: number): Promise<ExecutionResult> {
  const signed = await signStorageUrls(env.admin, outputs.map(o => o.url)).catch(() => outputs.map(o => o.url))
  const list = outputs.map((o, i) => ({ url: signed[i] ?? o.url, renderId: o.renderId }))
  return {
    ok: true,
    outputUrl: list[0].url,
    renderId: list[0].renderId,
    outputs: list,
    ...(nodesCharged !== undefined ? { nodesCharged } : {}),
  }
}

export async function executeRenderIntent(origin: string, cookie: string, intent: RenderIntent): Promise<ExecutionResult> {
  const upstream = await fetch(`${origin}/api/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({
      inputUrl: intent.params.inputUrl,
      anchorUrl: intent.params.anchorUrl,
      projectType: intent.params.projectType,
      engine: intent.params.engine,
      resolution: intent.params.resolution,
      refinementText: intent.params.refinementText,
    }),
  }).catch(() => null)

  if (!upstream) return { ok: false, error: UNREACHABLE, status: 502 }

  const payload = await upstream.json().catch(() => null) as
    | { outputUrl?: string; renderRecord?: { id?: string }; error?: string; message?: string }
    | null

  if (!upstream.ok || !payload?.outputUrl) {
    return {
      ok: false,
      error: payload?.message ?? payload?.error ?? 'A geração falhou. Se houve débito, os nodes foram estornados.',
      status: upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502,
    }
  }
  const renderId = payload.renderRecord?.id ?? null
  return { ok: true, outputUrl: payload.outputUrl, renderId, outputs: [{ url: payload.outputUrl, renderId }] }
}

export async function executeRender3Intent(env: ExecutionEnv, intent: Render3Intent): Promise<ExecutionResult> {
  let inputUrl: string
  try {
    inputUrl = await stageRender3Source(intent.userId, intent.params.sourceUrl)
  } catch (err) {
    console.warn('[nodi-exec] render3: cópia do print falhou:', String((err as Error)?.message ?? err).slice(0, 200))
    return { ok: false, error: NOT_CHARGED, status: 502 }
  }
  const call = await postJson(env, '/api/render3', {
    engine: intent.params.engine,
    light: intent.params.light,
    projectType: intent.params.projectType,
    sceneText: intent.params.sceneText ?? '',
    inputUrl,
  })
  if (!call) return { ok: false, error: UNREACHABLE, status: 502 }
  const outputs = Array.isArray(call.payload?.outputs)
    ? (call.payload!.outputs as Array<Record<string, unknown>>)
        .filter(o => str(o?.url))
        .map(o => ({ url: o.url as string, renderId: str(o.renderId) ?? null }))
    : []
  if (!call.res.ok || !outputs.length) {
    return failure(call.res, call.payload, 'A geração falhou. Se houve débito, os nodes foram estornados.')
  }
  const charged = call.payload?.nodesCharged
  return delivered(env, outputs, typeof charged === 'number' ? charged : undefined)
}

export async function executeUpscale3Intent(env: ExecutionEnv, intent: Upscale3Intent): Promise<ExecutionResult> {
  let sourceKey: string
  try {
    sourceKey = await stageUpscale3Source(env.admin, intent.userId, intent.params.sourceUrl)
  } catch (err) {
    console.warn('[nodi-exec] upscale3: cópia da imagem falhou:', String((err as Error)?.message ?? err).slice(0, 200))
    return { ok: false, error: NOT_CHARGED, status: 502 }
  }
  const call = await postJson(env, '/api/upscale3', { sourceKey, factor: intent.params.factor })
  if (!call) return { ok: false, error: UNREACHABLE, status: 502 }
  const url = str(call.payload?.url)
  if (!call.res.ok || !url) {
    return failure(call.res, call.payload, 'A ampliação falhou. Se houve débito, os nodes foram estornados.')
  }
  const charged = call.payload?.nodesCharged
  // A rota do Ampliar não devolve o id da linha do Histórico.
  return delivered(env, [{ url, renderId: null }], typeof charged === 'number' ? charged : undefined)
}

/** Executa qualquer intent pela rota do seu módulo. */
export function executeIntent(env: ExecutionEnv, intent: ExecIntent): Promise<ExecutionResult> {
  switch (intent.action) {
    case 'render': return executeRenderIntent(env.origin, env.cookie, intent)
    case 'render3': return executeRender3Intent(env, intent)
    case 'upscale3': return executeUpscale3Intent(env, intent)
  }
}
