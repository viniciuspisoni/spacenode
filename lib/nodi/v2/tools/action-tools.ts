// ── Tools de ação: artefatos e propostas supervisionadas ─────────────────────
//
// Nenhuma executa nada: produzem ARTEFATOS validados (recomendação, prompt,
// plano, chamado, proposta de ação, memória) que o painel renderiza e o
// usuário confirma. Iniciar geração vira um PRÉ-VOO com custo calculado pelas
// tabelas reais + saldo real do pagador + riscos — nunca nodes silenciosos.
//
// Execução direta (V3) cobre o Renderizar clássico, o Renderizar 3.0 e o
// Ampliar 3.0: cada um vira uma intent assinada que o executor leva à rota do
// próprio módulo (lib/nodi/v4/executor).
//
// Animar 3.0 NÃO executa pelo chat (o vídeo leva de 1 a 6 min): a proposta
// leva o custo real do motor e, ao confirmar, abre o Animar preenchido, com a
// imagem de partida (deep link ?source=) e as escolhas (handoff). O clique que
// gasta nodes continua sendo o "Gerar vídeo" da tela.

import { ENGINE_ORDER, isValidCombination, getNodesCost, type EngineId, type Resolution } from '@/lib/engines'
import { signIntent } from '../../v3/intents'
import {
  animar3Cost, render3Cost, resolveAnimar3Engine, resolveAnimar3Settings, resolveRender3Engine,
  resolveRender3Light, resolveUpscale3Factor, upscale3Cost,
} from '../../v3/modules3'
import { ANIMAR3_ENGINES, type Animar3EngineId } from '@/lib/animar3/engines'
import { assertSafeImageUrl } from '@/lib/edit-v3/ssrf'
import { RENDER3_ENGINES } from '@/lib/render3/config'
import { RENDER3_LIGHTS, type Render3Light } from '@/lib/render3/prompt'
import { resolveUploadImages } from '../uploads'
import { resolveGenerationImages } from '../images'
import { getVideoModel, listAvailableVideoModels } from '@/lib/video/models'
import { getEnabledModules } from '@/lib/nav/modules-config'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { TICKET_CATEGORY_LABEL } from '../../tickets'
import { sanitizeUserText, clampText } from '../../redact'
import { validateObject, ID_SPEC } from '../validate'
import { sanitizeMemoryPatch, memoryPatchIsEmpty } from '../memory'
import type { TicketCategory, TicketDraft } from '../../types'
import type {
  ConfigRecommendation, GenerationPlan, GenerationPreflight, PlanStep,
  PromptSuggestion, SupervisedAction, SupervisedActionType,
} from '../types'
import type { NodiTool, ToolContext } from './registry'
import type { NodiV2Capabilities } from '../flags'

type Modules3 = Pick<NodiV2Capabilities, 'render3' | 'upscale3' | 'animar3'>

const MODULE_IDS = ['renderizar', 'spaces', 'editar', 'ampliar', 'animar', 'finalizar', 'planta_humanizada'] as const
const ACTION_TYPES: SupervisedActionType[] = ['navigate', 'fill_prompt', 'apply_settings', 'start_generation']
const CATEGORIES: TicketCategory[] = ['generation_failed', 'unexpected_result', 'billing', 'access', 'question', 'other']

let actionSeq = 0
const actionId = () => `a${Date.now().toString(36)}${(actionSeq++).toString(36)}`

function moduleHref(moduleId: string): string | null {
  return getEnabledModules().find(m => m.id === moduleId)?.href ?? null
}

/** Rotas internas que uma proposta de navegação pode apontar. */
export function allowedRoutes(): Set<string> {
  return new Set([
    '/app', '/app/history', '/app/billing', '/app/conta', '/app/equipe', '/app/spaces',
    ...getEnabledModules().map(m => m.href),
  ])
}

function moduleLabel(moduleId: string): string {
  return getEnabledModules().find(m => m.id === moduleId)?.label ?? moduleId
}

/** Custo real de uma combinação módulo+settings, quando computável. Os
 *  módulos 3.0 só entram quando liberados para o usuário (`modules3`). */
export function estimateCost(moduleId: string, settings: Record<string, string>, modules3: Modules3 = {}): number | null {
  try {
    if (moduleId === 'renderizar' && modules3.render3) {
      const engine3 = resolveRender3Engine(settings.engine)
      if (engine3) return render3Cost(engine3)
    }
    if (moduleId === 'ampliar' && modules3.upscale3) return upscale3Cost()
    if (moduleId === 'animar' && modules3.animar3) {
      const a3 = resolveAnimar3Settings(settings)
      return a3.ok ? animar3Cost(a3.value.engine, a3.value.duration) : null
    }
    if (moduleId === 'renderizar' || moduleId === 'spaces') {
      const engine = settings.engine as EngineId
      const resolution = (settings.resolution ?? '2k') as Resolution
      if (engine && isValidCombination(engine, resolution)) return getNodesCost(engine, resolution)
      return null
    }
    if (moduleId === 'animar') {
      const model = settings.model ? getVideoModel(settings.model) : undefined
      const duration = settings.duration
      if (model && duration && model.costInNodes[duration] !== undefined) return model.costInNodes[duration]
      return null
    }
  } catch {}
  return null
}

/** Riscos honestos do pré-voo — mecânicos, sem opinião do modelo. */
export function preflightRisks(preflight: Omit<GenerationPreflight, 'risks'>): string[] {
  const risks: string[] = []
  if (preflight.estimatedNodes === null) {
    risks.push('Custo exato definido na ferramenta antes de confirmar (não estimável aqui).')
  } else if (preflight.balance !== null && preflight.estimatedNodes > preflight.balance) {
    risks.push(`Saldo insuficiente: custo ${preflight.estimatedNodes} nodes × saldo ${preflight.balance}.`)
  } else if (preflight.estimatedNodes >= 100) {
    risks.push('Custo alto — confira duração/resolução antes de confirmar.')
  }
  if (preflight.moduleId === 'animar') {
    risks.push('Vídeo pode ser bloqueado pelo filtro de conteúdo do provedor; nodes são estornados em falha.')
  }
  if (!preflight.imageLabel) {
    risks.push('Nenhuma imagem de partida definida — a ferramenta vai pedir o upload.')
  }
  return risks
}

/**
 * Animar 3.0: imagem de partida da proposta (anexo do chat ou geração do
 * usuário) → deep link do Animar (?source=). Anima o RESULTADO, não o print.
 * Só URL https que a página aceita (assertSafeImageUrl); fora disso, a tela
 * abre sem imagem e pede o envio.
 */
async function animar3Source(
  ctx: ToolContext,
  args: Record<string, unknown>,
): Promise<{ href: string; label: string } | null> {
  const base = moduleHref('animar')
  const uploaded = ctx.request.attachment?.kind === 'upload' ? ctx.request.attachment : null
  const srcKind = uploaded?.kind ?? (args.source_kind as string | undefined) ?? ctx.request.attachment?.kind
  const srcId = uploaded?.id ?? (args.source_id as string | undefined) ?? ctx.request.attachment?.id
  if (!base || !srcKind || !srcId || srcKind === 'video') return null
  const imgs = srcKind === 'upload'
    ? await resolveUploadImages(ctx.admin, ctx.userId, srcId)
    : await resolveGenerationImages(ctx.supabase, ctx.userId, srcKind as Parameters<typeof resolveGenerationImages>[2], srcId)
  const url = imgs?.outputUrl ?? imgs?.inputUrl
  if (!url || !url.startsWith('https://')) return null
  try { assertSafeImageUrl(url) } catch { return null }
  return {
    href: `${base}?source=${encodeURIComponent(url)}`,
    label: srcKind === 'upload' ? 'Imagem enviada' : `${imgs!.label} existente`,
  }
}

async function buildPreflight(
  ctx: ToolContext,
  moduleId: string,
  settings: Record<string, string>,
  prompt: string | undefined,
  imageLabel: string | undefined,
): Promise<GenerationPreflight> {
  const payer = await getPayerBalance(ctx.admin, ctx.userId).catch(() => null)
  const base = {
    moduleId,
    moduleLabel: moduleLabel(moduleId),
    engine: settings.engine ?? settings.model,
    settings,
    prompt,
    imageLabel,
    estimatedNodes: estimateCost(moduleId, settings, ctx.capabilities),
    balance: payer?.totalBalance ?? null,
  }
  return { ...base, risks: preflightRisks(base) }
}

export const actionTools: NodiTool[] = [
  {
    name: 'recomendar_configuracao',
    description: 'Registra a recomendação de módulo+engine+configurações para o objetivo do usuário (vira card no painel). Consulte engines/custos antes.',
    spec: {
      module_id: { type: 'string', required: true, enum: MODULE_IDS },
      engine: { type: 'string', required: false, maxLen: 80 },
      settings: { type: 'record', required: false, maxKeys: 8, maxLen: 80 },
      justificativa: { type: 'string', required: true, maxLen: 400 },
    },
    handler: async (args, ctx) => {
      const settings = (args.settings as Record<string, string>) ?? {}
      if (args.engine) settings.engine = String(args.engine)
      if (Object.keys(settings).length) ctx.scratch.lastSettings = { ...ctx.scratch.lastSettings, ...settings }
      const rec: ConfigRecommendation = {
        moduleId: args.module_id as string,
        moduleLabel: moduleLabel(args.module_id as string),
        engine: settings.engine ?? settings.model,
        settings,
        estimatedNodes: estimateCost(args.module_id as string, settings, ctx.capabilities) ?? undefined,
        rationale: clampText(String(args.justificativa), 400),
      }
      return { output: { recomendacao_registrada: rec }, artifact: { recommendation: rec } }
    },
  },
  {
    name: 'criar_prompt',
    description: 'Registra um prompt/direção criativa pronto pro usuário usar (vira card com "copiar"/"usar"). Escreva o prompt no vocabulário do módulo alvo.',
    spec: {
      module_id: { type: 'string', required: false, enum: MODULE_IDS },
      prompt: { type: 'string', required: true, maxLen: 900 },
      justificativa: { type: 'string', required: true, maxLen: 300 },
    },
    handler: async (args, ctx) => {
      const suggestion: PromptSuggestion = {
        prompt: sanitizeUserText(String(args.prompt), 900),
        rationale: clampText(String(args.justificativa), 300),
        moduleId: args.module_id as string | undefined,
      }
      ctx.scratch.lastPrompt = suggestion.prompt
      return { output: { prompt_registrado: true }, artifact: { promptSuggestion: suggestion } }
    },
  },
  {
    name: 'montar_plano',
    description: 'Registra um plano de geração/apresentação em etapas ordenadas usando SÓ módulos reais (vira card). Consulte módulos/custos antes; inclua custo estimado quando souber.',
    spec: { objetivo: { type: 'string', required: true, maxLen: 300 } },
    schemaOverride: {
      type: 'object',
      properties: {
        objetivo: { type: 'string' },
        observacoes: { type: 'string' },
        etapas: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              module_id: { type: 'string', enum: [...MODULE_IDS] },
              meta: { type: 'string' },
              engine: { type: 'string' },
              settings: { type: 'object', additionalProperties: { type: 'string' } },
            },
            required: ['module_id', 'meta'],
          },
        },
      },
      required: ['objetivo', 'etapas'],
    },
    handler: async (args, ctx) => {
      const rawSteps = Array.isArray(args.etapas) ? args.etapas.slice(0, 7) : []
      const steps: PlanStep[] = []
      for (const [i, raw] of rawSteps.entries()) {
        const v = validateObject(raw, {
          module_id: { type: 'string', required: true, enum: MODULE_IDS },
          meta: { type: 'string', required: true, maxLen: 240 },
          engine: { type: 'string', required: false, maxLen: 80 },
          settings: { type: 'record', required: false, maxKeys: 6, maxLen: 80 },
        })
        if (!v.ok) continue
        const s = v.value as { module_id: string; meta: string; engine?: string; settings?: Record<string, string> }
        const settings = s.settings ?? {}
        if (s.engine) settings.engine = s.engine
        steps.push({
          order: i + 1,
          moduleId: s.module_id,
          moduleLabel: moduleLabel(s.module_id),
          goal: s.meta,
          engine: settings.engine ?? settings.model,
          settings: Object.keys(settings).length ? settings : undefined,
          estimatedNodes: estimateCost(s.module_id, settings, ctx.capabilities) ?? undefined,
        })
      }
      if (!steps.length) return { output: { erro: 'nenhuma etapa válida — use module_id existente e meta curta' } }
      const total = steps.reduce((acc, s) => (s.estimatedNodes ? acc + s.estimatedNodes : acc), 0)
      const plan: GenerationPlan = {
        objective: clampText(String(args.objetivo), 300),
        steps,
        totalEstimatedNodes: total > 0 ? total : undefined,
        notes: typeof args.observacoes === 'string' ? clampText(args.observacoes, 300) : undefined,
      }
      return { output: { plano_registrado: { etapas: steps.length, total_nodes_estimado: plan.totalEstimatedNodes ?? 'parcial' } }, artifact: { plan } }
    },
  },
  {
    name: 'preparar_chamado',
    description: 'Monta o rascunho de chamado pro suporte (o usuário revisa e confirma no painel — nada é enviado por você).',
    spec: {
      categoria: { type: 'string', required: true, enum: CATEGORIES },
      titulo: { type: 'string', required: true, maxLen: 160 },
      descricao: { type: 'string', required: true, maxLen: 2000 },
      causa_provavel: { type: 'string', required: false, maxLen: 400 },
      generation_kind: { type: 'string', required: false, enum: ['render', 'edit', 'video', 'upscale', 'vista'] },
      generation_id: { ...ID_SPEC, required: false },
    },
    handler: async (args, ctx) => {
      const draft: TicketDraft = {
        title: sanitizeUserText(String(args.titulo), 160),
        description: sanitizeUserText(String(args.descricao), 2000),
        category: args.categoria as TicketCategory,
        priority: 'normal',
        probableCause: args.causa_provavel ? sanitizeUserText(String(args.causa_provavel), 400) : undefined,
        context: {
          route: ctx.request.nodi.route,
          module: ctx.request.nodi.moduleLabel ?? undefined,
          projectId: ctx.request.nodi.projectId ?? undefined,
          generationKind: args.generation_kind as TicketDraft['generationKind'],
          generationId: args.generation_id as string | undefined,
          planId: ctx.request.planId ?? undefined,
        },
      }
      return {
        output: { chamado_pronto: { categoria: TICKET_CATEGORY_LABEL[draft.category], titulo: draft.title } },
        artifact: { ticketDraft: draft },
      }
    },
  },
  {
    name: 'propor_acao',
    description: 'Propõe UMA ação na interface (o usuário confirma no painel): navigate (rota interna), fill_prompt (preencher direção criativa no módulo), apply_settings (engine/resolução etc.) ou start_generation (pré-voo com custo e saldo). No Renderizar, start_generation com origem (source_kind+source_id de uma geração do usuário, ou a imagem anexada) e projeto (interior|exterior) vira EXECUÇÃO DIRETA: após confirmar, a geração roda pelo chat. Renderizar 3.0: module_id renderizar com settings.engine = id do motor 3.0 (consultar_engines) e settings.luz opcional (original|dia|entardecer|noite). Ampliar 3.0: module_id ampliar com settings.escala 2x|4x e a origem (amplia o RESULTADO da geração; não precisa de projeto). Animar 3.0 (quando consultar_engines traz animar_3): module_id animar com settings.motor (id do motor), settings.duracao 5|10, settings.movimento e settings.formato opcionais, a origem (anima o RESULTADO da geração) e, se quiser, prompt = ajuste curto em português (até 200 caracteres); confirmar abre o Animar preenchido e o usuário clica em Gerar vídeo — não há execução no chat.',
    spec: {
      tipo: { type: 'string', required: true, enum: ACTION_TYPES },
      rotulo: { type: 'string', required: true, maxLen: 80 },
      rota: { type: 'string', required: false, maxLen: 100 },
      module_id: { type: 'string', required: false, enum: MODULE_IDS },
      prompt: { type: 'string', required: false, maxLen: 900 },
      settings: { type: 'record', required: false, maxKeys: 8, maxLen: 80 },
      imagem_rotulo: { type: 'string', required: false, maxLen: 120 },
      source_kind: { type: 'string', required: false, enum: ['render', 'edit', 'video', 'upscale', 'vista'] },
      source_id: { ...ID_SPEC, required: false },
      projeto: { type: 'string', required: false, enum: ['interior', 'exterior'] },
    },
    handler: async (args, ctx) => {
      if (!ctx.capabilities.actions) return { output: { erro: 'ações supervisionadas desativadas neste ambiente' } }
      const tipo = args.tipo as SupervisedActionType
      const label = clampText(String(args.rotulo), 80)

      if (tipo === 'navigate') {
        // aceita module_id OU rota — o modelo não precisa decorar hrefs
        const fromModule = args.module_id ? moduleHref(String(args.module_id)) : null
        const rota = fromModule ?? String(args.rota ?? '')
        if (!allowedRoutes().has(rota)) {
          return { output: { erro: `rota inválida — use module_id (${MODULE_IDS.join('|')}) ou uma destas rotas: ${[...allowedRoutes()].join(', ')}` } }
        }
        const action: SupervisedAction = { id: actionId(), type: 'navigate', label, href: rota }
        return { output: { acao_proposta: tipo, rota }, artifact: { proposals: [action] } }
      }

      const moduleId = args.module_id as string | undefined
      if (!moduleId) return { output: { erro: 'module_id é obrigatório para essa ação' } }
      // O modelo costuma mandar settings no apply_settings e propor a geração
      // em seguida sem repetir — herdamos do rascunho do request o que faltar
      // (achado do smoke real: pré-voo sem engine ficava sem custo).
      const settings = { ...ctx.scratch.lastSettings, ...((args.settings as Record<string, string>) ?? {}) }
      const prompt = args.prompt ? sanitizeUserText(String(args.prompt), 900) : ctx.scratch.lastPrompt
      if (Object.keys(settings).length) ctx.scratch.lastSettings = { ...settings }
      if (prompt) ctx.scratch.lastPrompt = prompt

      // Renderizar 3.0 / Ampliar 3.0: nome do usuário → valor da rota.
      const engine3 = moduleId === 'renderizar' ? resolveRender3Engine(settings.engine) : null
      if (engine3) {
        if (!ctx.capabilities.render3) {
          return { output: { erro: 'o Renderizar 3.0 ainda não está liberado para esta conta — use um motor do Renderizar (consultar_engines)' } }
        }
        const light = resolveRender3Light(settings.luz ?? settings.light)
        if (!light) return { output: { erro: `luz inválida — use ${RENDER3_LIGHTS.join('|')}` } }
        settings.engine = engine3
        settings.luz = light
        delete settings.light
      }
      const upscale3 = moduleId === 'ampliar' && ctx.capabilities.upscale3 === true
      if (upscale3) {
        const factor = resolveUpscale3Factor(settings.escala ?? settings.fator ?? settings.factor ?? settings.scale)
        if (!factor) return { output: { erro: 'escala inválida — o Ampliar faz 2x ou 4x' } }
        settings.escala = `${factor}x`
        delete settings.fator
        delete settings.factor
        delete settings.scale
      }
      // Animar 3.0: motor, duração, movimento e formato no vocabulário da tela.
      const animar3 = moduleId === 'animar' && ctx.capabilities.animar3 === true
      let animar3Switched: string | null = null
      if (animar3) {
        // engine/model herdados de outra proposta deste pedido (ex.: o motor de
        // um render) não são motor de vídeo: só valem se vieram nesta chamada
        // ou se são nome de motor do Animar.
        const explicit = (args.settings as Record<string, string> | undefined) ?? {}
        for (const k of ['engine', 'model']) {
          if (settings[k] !== undefined && explicit[k] === undefined && !resolveAnimar3Engine(settings[k])) delete settings[k]
        }
        const a3 = resolveAnimar3Settings(settings)
        if (!a3.ok) return { output: { erro: a3.error } }
        for (const k of ['motor', 'engine', 'model', 'duracao', 'duration', 'movimento', 'take', 'formato', 'format']) delete settings[k]
        settings.motor = a3.value.engine
        settings.duracao = a3.value.duration
        if (a3.value.take) settings.movimento = a3.value.take
        if (a3.value.format) settings.formato = a3.value.format
        ctx.scratch.lastSettings = { ...settings }
        animar3Switched = a3.value.switched
      }

      // validação dura das combinações que conhecemos
      if (!engine3 && settings.engine && (moduleId === 'renderizar' || moduleId === 'spaces')) {
        const engine = settings.engine as EngineId
        const resolution = (settings.resolution ?? '2k') as Resolution
        if (!ENGINE_ORDER.includes(engine) || !isValidCombination(engine, resolution)) {
          return { output: { erro: `combinação inválida: ${settings.engine} × ${settings.resolution ?? '2k'}` } }
        }
      }
      if (moduleId === 'animar' && !animar3 && settings.model && !listAvailableVideoModels().some(m => m.id === settings.model)) {
        return { output: { erro: 'modelo de vídeo indisponível' } }
      }
      // O ajuste do Animar 3.0 é curto (a tela guarda até 200 caracteres).
      const actionPrompt = animar3 && prompt ? prompt.slice(0, 200).trim() : prompt

      if (tipo === 'start_generation') {
        const preflight = await buildPreflight(ctx, moduleId, settings, actionPrompt, args.imagem_rotulo as string | undefined)
        if (engine3) preflight.engine = RENDER3_ENGINES[engine3].name
        if (animar3) preflight.engine = ANIMAR3_ENGINES[settings.motor as Animar3EngineId].name
        const cost = preflight.estimatedNodes
        const action: SupervisedAction = {
          id: actionId(), type: tipo,
          label: cost === null ? label
            : upscale3 ? `Ampliar ${settings.escala} por ${cost} nodes`
            : animar3 ? `Preparar vídeo de ${settings.duracao} s · ${cost} nodes`
            : `Gerar por ${cost} nodes`,
          moduleId, prompt: actionPrompt, settings, preflight,
        }

        // Animar 3.0: a imagem de partida vai no deep link; confirmar abre a
        // tela preenchida (nada é gerado pelo chat).
        if (animar3) {
          const source = await animar3Source(ctx, args)
          if (source) {
            action.href = source.href
            preflight.imageLabel = source.label
            preflight.risks = preflightRisks(preflight)
          }
          return {
            output: {
              acao_proposta: tipo,
              execucao_direta: false,
              ao_confirmar: 'abre o Animar preenchido; o usuário clica em Gerar vídeo',
              motor: preflight.engine,
              ...(animar3Switched ? { motor_trocado: animar3Switched } : {}),
              imagem_de_partida: source ? source.label : 'nenhuma — a tela vai pedir',
              custo_estimado: preflight.estimatedNodes,
              saldo: preflight.balance,
              riscos: preflight.risks,
            },
            artifact: { proposals: [action] },
          }
        }

        // V3: origem resolvível + projeto (no render) + custo computável →
        // intent assinada (confirmar EXECUTA; sem isso, confirmar abre a
        // ferramenta preenchida).
        const kind = moduleId === 'renderizar' ? (engine3 ? 'render3' : 'render') : upscale3 ? 'upscale3' : null
        if (ctx.capabilities.execute && kind && cost !== null) {
          const uploaded = ctx.request.attachment?.kind === 'upload' ? ctx.request.attachment : null
          const srcKind = uploaded?.kind ?? (args.source_kind as string) ?? ctx.request.attachment?.kind
          const srcId = uploaded?.id ?? (args.source_id as string) ?? ctx.request.attachment?.id
          const projeto = args.projeto as 'interior' | 'exterior' | undefined
          if (srcKind && srcId && (projeto || kind === 'upscale3')) {
            const imgs = srcKind === 'upload'
              ? await resolveUploadImages(ctx.admin, ctx.userId, srcId)
              : await resolveGenerationImages(
                  ctx.supabase, ctx.userId, srcKind as Parameters<typeof resolveGenerationImages>[2], srcId,
                )
            // Render parte do PRINT (a saída anterior pode já ter deriva de
            // material); o Ampliar amplia o RESULTADO.
            const sourceUrl = kind === 'upscale3'
              ? imgs?.outputUrl ?? imgs?.inputUrl
              : imgs?.inputUrl ?? imgs?.outputUrl
            if (sourceUrl) {
              action.executable = true
              if (kind === 'render') {
                action.intentToken = signIntent({
                  userId: ctx.userId,
                  action: 'render',
                  cost,
                  params: {
                    inputUrl: sourceUrl,
                    projectType: projeto!,
                    engine: settings.engine ?? 'vega',
                    resolution: settings.resolution ?? '2k',
                    refinementText: prompt,
                  },
                })
              } else if (kind === 'render3') {
                action.intentToken = signIntent({
                  userId: ctx.userId,
                  action: 'render3',
                  cost,
                  params: {
                    sourceUrl,
                    engine: engine3!,
                    projectType: projeto!,
                    light: settings.luz as Render3Light,
                    ...(prompt ? { sceneText: prompt.slice(0, 500) } : {}),
                  },
                })
              } else {
                action.intentToken = signIntent({
                  userId: ctx.userId,
                  action: 'upscale3',
                  cost,
                  params: { sourceUrl, factor: settings.escala === '4x' ? 4 : 2 },
                })
              }
              preflight.imageLabel = srcKind === 'upload'
                ? (kind === 'upscale3' ? 'Imagem enviada' : 'Print enviado')
                : (preflight.imageLabel ?? `${imgs!.label} existente`)
              preflight.risks = preflightRisks(preflight)
            }
          }
        }

        return {
          output: {
            acao_proposta: tipo,
            execucao_direta: action.executable === true,
            custo_estimado: preflight.estimatedNodes,
            saldo: preflight.balance,
            riscos: preflight.risks,
          },
          artifact: { proposals: [action] },
        }
      }

      const action: SupervisedAction = { id: actionId(), type: tipo, label, moduleId, prompt: actionPrompt, settings }
      return { output: { acao_proposta: tipo }, artifact: { proposals: [action] } }
    },
  },
  {
    name: 'propor_plano_projeto',
    description: 'Propõe salvar/atualizar o PLANO DO PROJETO (objetivo + etapas ordenadas com módulo, meta e status). O usuário confirma no painel; o plano fica persistente no projeto e você deve consultá-lo (consultar_memoria_projeto) antes de sugerir passos.',
    spec: {
      space_id: { ...ID_SPEC, required: false },
      motivo: { type: 'string', required: true, maxLen: 200 },
      objetivo: { type: 'string', required: true, maxLen: 300 },
    },
    schemaOverride: {
      type: 'object',
      properties: {
        space_id: { type: 'string' },
        motivo: { type: 'string' },
        objetivo: { type: 'string' },
        etapas: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              module_id: { type: 'string', enum: [...MODULE_IDS] },
              meta: { type: 'string' },
              status: { type: 'string', enum: ['pendente', 'feita'] },
            },
            required: ['module_id', 'meta'],
          },
        },
      },
      required: ['motivo', 'objetivo', 'etapas'],
    },
    handler: async (args, ctx) => {
      if (!ctx.capabilities.memory) return { output: { erro: 'memória de projeto desativada neste ambiente' } }
      const spaceId = (args.space_id as string) ?? ctx.request.nodi.projectId
      if (!spaceId) return { output: { erro: 'nenhum projeto aberto — plano é por projeto' } }
      const rawSteps = Array.isArray(args.etapas) ? args.etapas.slice(0, 10) : []
      const steps = rawSteps.map((raw, i) => {
        const o = raw as Record<string, unknown>
        const moduleId = MODULE_IDS.includes(o.module_id as (typeof MODULE_IDS)[number]) ? String(o.module_id) : 'renderizar'
        const settings: Record<string, string> = {}
        return {
          order: i + 1,
          moduleId,
          moduleLabel: moduleLabel(moduleId),
          goal: clampText(String(o.meta ?? ''), 200),
          status: (o.status === 'feita' ? 'feita' : 'pendente') as 'feita' | 'pendente',
          estimatedNodes: estimateCost(moduleId, settings) ?? undefined,
        }
      }).filter(s => s.goal)
      if (!steps.length) return { output: { erro: 'nenhuma etapa válida' } }
      return {
        output: { plano_proposto: { etapas: steps.length } },
        artifact: {
          memoryProposal: {
            spaceId,
            patch: { plan: { objective: clampText(String(args.objetivo), 300), steps } },
            reason: clampText(String(args.motivo), 200),
          },
        },
      }
    },
  },
  {
    name: 'propor_memoria',
    description: 'Propõe salvar na memória do projeto uma decisão APROVADA pelo usuário (estilo, materiais, iluminação, imagem principal, elementos que não podem mudar). O usuário confirma no painel.',
    spec: {
      space_id: { ...ID_SPEC, required: false },
      motivo: { type: 'string', required: true, maxLen: 200 },
      estilo: { type: 'string', required: false, maxLen: 400 },
      materiais: { type: 'string', required: false, maxLen: 400 },
      iluminacao: { type: 'string', required: false, maxLen: 400 },
      imagem_principal: { type: 'string', required: false, maxLen: 200 },
      elementos_travados: { type: 'string', required: false, maxLen: 600 },
      decisoes: { type: 'string[]', required: false, maxItems: 5, maxLen: 200 },
    },
    handler: async (args, ctx) => {
      if (!ctx.capabilities.memory) return { output: { erro: 'memória de projeto desativada neste ambiente' } }
      const spaceId = (args.space_id as string) ?? ctx.request.nodi.projectId
      if (!spaceId) return { output: { erro: 'nenhum projeto aberto — memória é por projeto' } }
      const patch = sanitizeMemoryPatch({
        style: args.estilo, materials: args.materiais, lighting: args.iluminacao,
        mainImage: args.imagem_principal, lockedElements: args.elementos_travados,
        decisions: args.decisoes,
      })
      if (memoryPatchIsEmpty(patch)) return { output: { erro: 'nada para salvar — informe pelo menos um campo' } }
      return {
        output: { memoria_proposta: true },
        artifact: { memoryProposal: { spaceId, patch, reason: clampText(String(args.motivo), 200) } },
      }
    },
  },
]
