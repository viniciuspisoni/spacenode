// ── Intents de execução do Nodi V3 (server-only) ─────────────────────────────
//
// Quando o copiloto propõe uma execução direta (gerar de verdade, com débito),
// o SERVIDOR monta e ASSINA a intent completa (usuário, ação, payload, custo,
// validade). O painel só devolve o token opaco na confirmação — o client não
// escolhe payload nem custo, e token adulterado/vencido/de outro usuário é
// recusado. HMAC-SHA256; segredo próprio (NODI_ACTION_SECRET) com derivação
// do service key como fallback (zero fricção de env em dev).
//
// Três ações, cada uma executada pela rota do próprio módulo (lib/nodi/v4/
// executor): 'render' (Renderizar clássico, /api/generate), 'render3'
// (Renderizar 3.0, /api/render3) e 'upscale3' (Ampliar 3.0, /api/upscale3).

import { createHmac, timingSafeEqual } from 'node:crypto'
import { isRender3EngineId, type Render3EngineId } from '@/lib/render3/config'
import { isRender3Light, type Render3Light } from '@/lib/render3/prompt'
import { isUpscale3Factor, type Upscale3Factor } from '@/lib/upscale3/scale'

export interface RenderIntentParams {
  inputUrl: string
  anchorUrl?: string
  projectType: 'interior' | 'exterior'
  engine: string
  resolution: string
  refinementText?: string
}

export interface Render3IntentParams {
  /** Print do usuário (URL do Storage resolvida no servidor, nunca vinda do modelo). */
  sourceUrl: string
  engine: Render3EngineId
  projectType: 'interior' | 'exterior'
  light: Render3Light
  /** Direção da cena (vai como sceneText; /api/render3 corta em 500). */
  sceneText?: string
}

export interface Upscale3IntentParams {
  /** Imagem a ampliar (URL do Storage resolvida no servidor). */
  sourceUrl: string
  factor: Upscale3Factor
}

interface IntentBase {
  v: 1
  userId: string
  cost: number
  /** epoch ms de expiração (proposta velha não executa) */
  exp: number
}

export type RenderIntent = IntentBase & { action: 'render'; params: RenderIntentParams }
export type Render3Intent = IntentBase & { action: 'render3'; params: Render3IntentParams }
export type Upscale3Intent = IntentBase & { action: 'upscale3'; params: Upscale3IntentParams }
export type ExecIntent = RenderIntent | Render3Intent | Upscale3Intent
export type ExecAction = ExecIntent['action']

/** Omit que respeita a união (o Omit comum colapsa nas chaves em comum). */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
type IntentDraft = DistributiveOmit<ExecIntent, 'v' | 'exp'>

const INTENT_TTL_MS = 10 * 60_000

function secret(): string {
  const own = process.env.NODI_ACTION_SECRET?.trim()
  if (own) return own
  const derived = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!derived) throw new Error('NODI_ACTION_SECRET/SUPABASE_SERVICE_ROLE_KEY ausentes')
  return `nodi-v3:${derived}`
}

const b64url = (buf: Buffer) => buf.toString('base64url')

function hmac(payload: string): string {
  return b64url(createHmac('sha256', secret()).update(payload).digest())
}

export function signIntent(intent: IntentDraft, now = Date.now()): string {
  const full = { v: 1, exp: now + INTENT_TTL_MS, ...intent } as ExecIntent
  const payload = b64url(Buffer.from(JSON.stringify(full), 'utf8'))
  return `${payload}.${hmac(payload)}`
}

const PROJECT_TYPES = new Set(['interior', 'exterior'])
const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0

/** Confere os parâmetros de cada ação: assinatura válida não basta se o formato mudou. */
function paramsOk(intent: ExecIntent): boolean {
  const p = intent.params as unknown as Record<string, unknown> | undefined
  if (!p) return false
  switch (intent.action) {
    case 'render':
      return isText(p.inputUrl)
    case 'render3':
      return isText(p.sourceUrl) && isRender3EngineId(p.engine) && PROJECT_TYPES.has(String(p.projectType)) &&
        isRender3Light(p.light)
    case 'upscale3':
      return isText(p.sourceUrl) && isUpscale3Factor(p.factor)
    default:
      return false
  }
}

/** Verifica assinatura, validade e dono. null = recusa (sem detalhes ao client). */
export function verifyIntent(token: string, userId: string, now = Date.now()): ExecIntent | null {
  const dot = token.lastIndexOf('.')
  if (dot <= 0 || token.length > 4096) return null
  const payload = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  const expected = hmac(payload)
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  try {
    const intent = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as ExecIntent
    if (intent.v !== 1) return null
    if (intent.userId !== userId) return null
    if (typeof intent.exp !== 'number' || now > intent.exp) return null
    if (typeof intent.cost !== 'number' || !paramsOk(intent)) return null
    return intent
  } catch {
    return null
  }
}

/** Imagem de partida da intent (para a revisão original × resultado). */
export function intentSourceUrl(intent: ExecIntent): string {
  return intent.action === 'render' ? intent.params.inputUrl : intent.params.sourceUrl
}
