// ── Flags do Nodi V2 (server-only, mesmo modelo da V1) ───────────────────────
//
// Tudo desligado por padrão. Ordem de gate no runtime:
//   NODI_ENABLED (V1, casco) → NODI_V2_ENABLED (orquestrador) →
//   NODI_V2_AUDIENCE (equipe | pagantes | todos; padrão equipe, ou o legado
//   NODI_INTERNAL_USERS_ONLY=0 = todos)
//   → capacidades individuais (multimodal / memória / ações supervisionadas).
//
// A checagem de usuário interno reusa lib/auth/privileged (INTERNAL_STAFF_EMAILS
// ou profiles.role) — a mesma porta do Diagnóstico técnico do Histórico.

import type { SupabaseClient } from '@supabase/supabase-js'
import { isInternalStaff } from '@/lib/auth/privileged'
import { isPayingAccount } from '@/lib/billing/paying'
import { canUseRender3 } from '@/lib/render3/access'
import { canUseUpscale3 } from '@/lib/upscale3/access'
import { canUseAnimar3 } from '@/lib/animar3/access'

export function isNodiV2Enabled(): boolean {
  return process.env.NODI_V2_ENABLED === '1'
}

/** Default FECHADO: só abre pra todo mundo com NODI_INTERNAL_USERS_ONLY=0 explícito. */
export function isNodiV2InternalOnly(): boolean {
  return process.env.NODI_INTERNAL_USERS_ONLY !== '0'
}

/**
 * Provedor do modelo do copiloto. Padrão: Gemini direto (@google/genai).
 * NODI_V2_PROVIDER=gateway: Vercel AI Gateway com GPT-6 Luna e GPT-6.2 Sol
 * (docs/ASSISTENTE-3.0-ESTUDO-2026-12.md). A visão das tools continua no Gemini.
 */
export function nodiV2Provider(): 'gemini' | 'gateway' {
  return process.env.NODI_V2_PROVIDER?.trim().toLowerCase() === 'gateway' ? 'gateway' : 'gemini'
}

export function isNodiMultimodalEnabled(): boolean {
  return process.env.NODI_MULTIMODAL_ENABLED === '1'
}

export function isNodiProjectMemoryEnabled(): boolean {
  return process.env.NODI_PROJECT_MEMORY_ENABLED === '1'
}

export function isNodiSupervisedActionsEnabled(): boolean {
  return process.env.NODI_SUPERVISED_ACTIONS_ENABLED === '1'
}

/** V3: execução direta pelo chat (gera de verdade após confirmação). Exige ações supervisionadas. */
export function isNodiV3ExecuteEnabled(): boolean {
  return process.env.NODI_V3_EXECUTE_ENABLED === '1' && isNodiSupervisedActionsEnabled()
}

/**
 * Quem vê o copiloto (NODI_V2_AUDIENCE):
 *   equipe   — só a equipe interna (padrão);
 *   pagantes — equipe + contas com assinatura ou contrato ativo;
 *   todos    — todo usuário logado; o grátis fica no Luna com teto baixo.
 * Sem NODI_V2_AUDIENCE vale o legado: NODI_INTERNAL_USERS_ONLY=0 abre para todos.
 */
export type NodiV2Audience = 'equipe' | 'pagantes' | 'todos'

export function nodiV2Audience(): NodiV2Audience {
  const raw = process.env.NODI_V2_AUDIENCE?.trim().toLowerCase()
  if (raw === 'equipe' || raw === 'pagantes' || raw === 'todos') return raw
  return isNodiV2InternalOnly() ? 'equipe' : 'todos'
}

/** Nível de quem usa: define teto diário e se o Sol (planejamento) entra. */
export type NodiV2Level = 'staff' | 'paid' | 'free'

export interface NodiV2Access {
  allowed: boolean
  level: NodiV2Level | null
}

/** O usuário pode usar a V2, e em que nível? Equipe primeiro; depois assinatura real. */
export async function resolveNodiV2Access(
  admin: SupabaseClient,
  user: { id: string; email?: string | null },
): Promise<NodiV2Access> {
  if (!isNodiV2Enabled()) return { allowed: false, level: null }
  if (await isInternalStaff(admin, user)) return { allowed: true, level: 'staff' }
  const audience = nodiV2Audience()
  if (audience === 'equipe') return { allowed: false, level: null }
  if (await isPayingAccount(admin, user.id)) return { allowed: true, level: 'paid' }
  return audience === 'todos' ? { allowed: true, level: 'free' } : { allowed: false, level: null }
}

/** O usuário atual pode usar a V2? (flag geral + público do copiloto). */
export async function isNodiV2EnabledFor(
  admin: SupabaseClient,
  user: { id: string; email?: string | null },
): Promise<boolean> {
  return (await resolveNodiV2Access(admin, user)).allowed
}

/** Capacidades expostas ao painel (bootstrap) — booleans, nunca os envs. */
export interface NodiV2Capabilities {
  v2: boolean
  multimodal: boolean
  memory: boolean
  actions: boolean
  /** V3: o copiloto executa a geração após confirmação no chat */
  execute: boolean
  /** Renderizar 3.0 liberado para este usuário (mesmo portão de /api/render3). */
  render3?: boolean
  /** Ampliar 3.0 liberado para este usuário (mesmo portão de /api/upscale3). */
  upscale3?: boolean
  /** Animar 3.0 liberado para este usuário (mesmo portão de /api/animar3/jobs). */
  animar3?: boolean
}

export function capabilitiesFor(v2Allowed: boolean): NodiV2Capabilities {
  return {
    v2: v2Allowed,
    multimodal: v2Allowed && isNodiMultimodalEnabled(),
    memory: v2Allowed && isNodiProjectMemoryEnabled(),
    actions: v2Allowed && isNodiSupervisedActionsEnabled(),
    execute: v2Allowed && isNodiV3ExecuteEnabled(),
  }
}

/**
 * Completa as capacidades com os módulos 3.0 que ESTE usuário pode usar. É o
 * mesmo portão das rotas (canUseRender3/canUseUpscale3/canUseAnimar3): o Nodi
 * só propõe o que a rota aceitaria, e a rota confere de novo na execução.
 */
export async function withModules3(
  caps: NodiV2Capabilities,
  admin: SupabaseClient,
  user: { id: string; email?: string | null },
): Promise<NodiV2Capabilities> {
  if (!caps.v2) return caps
  const [render3, upscale3, animar3] = await Promise.all([
    canUseRender3(admin, user).catch(() => false),
    canUseUpscale3(admin, user).catch(() => false),
    canUseAnimar3(admin, user).catch(() => false),
  ])
  return { ...caps, render3, upscale3, animar3 }
}
