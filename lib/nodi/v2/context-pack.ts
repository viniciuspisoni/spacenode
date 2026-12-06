// ── Contexto estruturado do request (server-side) ────────────────────────────
//
// Montado UMA vez por request e injetado no primeiro turno, demarcado como
// DADO (wrapUntrusted). Contém só o que o servidor confirmou: rota/módulo
// derivados NO SERVIDOR (nunca o que o client alega), saldo do pagador e
// plano. Detalhe de projeto/geração fica nas tools — o modelo busca quando
// precisa (contexto inicial barato; profundidade sob demanda).

import type { SupabaseClient } from '@supabase/supabase-js'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { getPlanById, type PlanId } from '@/lib/plans'
import { deriveNodiContext } from '../context'
import type { NodiContext } from '../types'
import type { NodiAttachment } from './types'
import { readRecentGenerations } from '../diagnostics'
import { computeJourney, type NodiJourney } from '../journey'
import { wrapUntrusted } from './system-prompt'

export interface RequestContext {
  nodi: NodiContext
  planId: string | null
  planName: string | null
  balance: number | null
  /** Nodes extras (avulsos; 12 meses desde a regra de dezembro/2026). */
  extras: number | null
  attachment: NodiAttachment | null
  journey?: NodiJourney
}

export async function buildRequestContext(
  admin: SupabaseClient,
  userId: string,
  route: string,
  attachment: NodiAttachment | null,
  supabase?: SupabaseClient,
  multimodal = false,
): Promise<RequestContext> {
  const nodi = deriveNodiContext(route)
  let planId: string | null = null
  let balance: number | null = null
  let extras: number | null = null
  try {
    const payer = await getPayerBalance(admin, userId)
    planId = (payer?.planId as string) ?? null
    balance = typeof payer?.planBalance === 'number' ? payer.planBalance : null
    extras = typeof payer?.extraBalance === 'number' ? payer.extraBalance : null
  } catch {
    // saldo indisponível não derruba a conversa — as tools reportam se preciso
  }
  const planName = planId ? getPlanById(planId as PlanId)?.name ?? planId : null
  const recent = supabase ? await readRecentGenerations(supabase, userId) : null
  const journey = recent ? computeJourney({ recent: recent.generations, available: recent.available,
    balance: balance !== null ? balance + (extras ?? 0) : null, multimodal }) : undefined
  return { nodi, planId, planName, balance, extras, attachment, journey }
}

/** Bloco de contexto pro primeiro turno do modelo. */
export function contextBlock(ctx: RequestContext): string {
  const lines = [
    `rota: ${ctx.nodi.route}`,
    `modulo: ${ctx.nodi.moduleLabel ?? 'nenhum'} (${ctx.nodi.moduleId ?? '-'})`,
    ctx.nodi.projectId ? `projeto_aberto: ${ctx.nodi.projectId}` : 'projeto_aberto: nenhum',
    ctx.nodi.vistaId ? `vista_aberta: ${ctx.nodi.vistaId}` : null,
    ctx.planName ? `plano: ${ctx.planName}` : 'plano: desconhecido',
    ctx.balance !== null ? `saldo_nodes_mensais: ${ctx.balance}` : 'saldo_nodes_mensais: desconhecido',
    ctx.extras !== null && ctx.extras > 0 ? `saldo_nodes_extras: ${ctx.extras}` : null,
    ctx.attachment ? ctx.attachment.kind === 'upload' ? 'imagem_anexada: print enviado pelo usuário (usar analisar_print; geração requer confirmação)' : `imagem_anexada: ${ctx.attachment.kind} ${ctx.attachment.id}` : 'imagem_anexada: nenhuma',
    ctx.journey ? `jornada_confirmada_da_conta: ${JSON.stringify(ctx.journey)}` : null,
    ctx.nodi.extra ? `contexto_da_pagina: ${JSON.stringify(ctx.nodi.extra)}` : null,
  ].filter(Boolean)
  return wrapUntrusted('CONTEXTO DA SESSÃO', lines.join('\n'))
}
