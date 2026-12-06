// ── Sessão do copiloto via Vercel AI Gateway (GPT-6 Luna / GPT-6.2 Sol) ───────
//
// Segunda implementação de NodiLlmSession, escolhida por NODI_V2_PROVIDER=gateway
// (desligada por padrão; sem a flag nada muda). Decisão e números no
// docs/ASSISTENTE-3.0-ESTUDO-2026-12.md (bench de 04/12/2026):
//   · "rápido": GPT-6 Luna para conversa e ferramentas (48 de 49, US$ 0,0005/turno);
//   · "cérebro": GPT-6.2 Sol para planejar o projeto (49 de 49, US$ 0,0064/turno).
//   Reserva automática do Gateway quando o modelo principal cair.
//
// Configuração que o bench mostrou necessária:
//   · retenção zero obrigatória (Luna e Sol só têm retenção zero em parte dos
//     provedores; o filtro do Gateway descarta os outros);
//   · raciocínio "low" e teto de saída com folga (o raciocínio gasta o mesmo
//     teto; com 900 tokens os modelos de raciocínio podem não responder);
//   · último passo sem ferramentas, para a resposta sair sempre.
//
// As ferramentas vão SEM execute: o AI SDK devolve as chamadas e para, e o
// orquestrador continua dono da execução, do orçamento e do prazo (o mesmo
// contrato da sessão do Gemini). Credencial: OIDC da Vercel ou
// AI_GATEWAY_API_KEY, como o piloto da primeira imagem.

import {
  generateText, jsonSchema, tool,
  type JSONValue, type LanguageModel, type ModelMessage, type ToolResultPart, type ToolSet,
} from 'ai'
import type { CreateSessionOpts, LlmStep, LlmToolCall, LlmUsage, NodiLlmSession, NodiV2Tier } from './llm'

interface GatewayTierModel {
  id: string
  /** reservas, em ordem, só com modelos que têm retenção zero em todo provedor */
  fallbacks: string[]
}

// IDs do catálogo do Gateway conferidos no bench de 04/12/2026. As reservas são
// as do estudo: Muse Ember (48/49) e Haiku 5.5 (47/49) para o rápido; Sonnet 5.5
// (48/49, 7× o custo do Sol) para o cérebro.
export const NODI_V2_GATEWAY_MODELS: Record<NodiV2Tier, GatewayTierModel> = {
  fast: { id: 'openai/gpt-6-luna', fallbacks: ['meta/muse-ember', 'anthropic/claude-haiku-5.5'] },
  brain: { id: 'openai/gpt-6.2-sol', fallbacks: ['anthropic/claude-sonnet-5.5'] },
}

/** O raciocínio "low" consome o mesmo teto de saída; abaixo disso o bench viu respostas vazias. */
export const GATEWAY_MIN_OUTPUT_TOKENS = 2_500

/** Modelo de cada nível. NODI_V2_GATEWAY_FAST_MODEL / _BRAIN_MODEL trocam sem deploy de código. */
export function gatewayModelFor(tier: NodiV2Tier): string {
  const env = tier === 'brain' ? process.env.NODI_V2_GATEWAY_BRAIN_MODEL : process.env.NODI_V2_GATEWAY_FAST_MODEL
  return env?.trim() || NODI_V2_GATEWAY_MODELS[tier].id
}

export interface GatewaySessionOpts extends CreateSessionOpts {
  /** só para testes: modelo falso no lugar do Gateway */
  languageModel?: LanguageModel
}

/** Saída de tool como JSON puro (o orquestrador já devolve objetos simples). */
function toJsonValue(output: unknown): JSONValue {
  if (output === undefined) return null
  try {
    return JSON.parse(JSON.stringify(output)) as JSONValue
  } catch {
    return { erro: 'resultado da ferramenta não pôde ser lido' }
  }
}

const NOT_RUN = { erro: 'ferramenta não executada neste passo (limite de chamadas por passo) — siga com o que já tem' }

export function createGatewayNodiSession(opts: GatewaySessionOpts): NodiLlmSession {
  const tier: NodiV2Tier = opts.tier ?? 'fast'
  const modelId = opts.model ?? gatewayModelFor(tier)
  // Reserva só faz sentido para o modelo padrão do nível; um modelo trocado
  // por env vai sozinho (quem trocou escolhe a reserva).
  const fallbacks = modelId === NODI_V2_GATEWAY_MODELS[tier].id ? NODI_V2_GATEWAY_MODELS[tier].fallbacks : []
  const messages: ModelMessage[] = []
  const usage: LlmUsage = { inputTokens: 0, outputTokens: 0 }
  let costKnown = true
  let costUsd = 0
  let servedBy = modelId
  /** chamadas do último passo do modelo que ainda esperam resultado */
  let pending: LlmToolCall[] = []

  const tools: ToolSet = {}
  for (const d of opts.tools) {
    tools[d.name] = tool({
      description: d.description,
      inputSchema: jsonSchema(d.parametersJsonSchema as Parameters<typeof jsonSchema>[0]),
    })
  }

  async function generate(final: boolean): Promise<LlmStep> {
    const result = await generateText({
      model: opts.languageModel ?? modelId,
      instructions: opts.system,
      messages,
      tools,
      toolChoice: final ? 'none' : 'auto',
      reasoning: 'low',
      maxOutputTokens: Math.max(opts.maxOutputTokens, GATEWAY_MIN_OUTPUT_TOKENS),
      providerOptions: {
        gateway: { zeroDataRetention: true, ...(fallbacks.length ? { models: fallbacks } : {}) },
        openai: { reasoningEffort: 'low' },
      },
      maxRetries: 1,
      timeout: opts.turnTimeoutMs,
    })

    usage.inputTokens += result.totalUsage.inputTokens ?? 0
    usage.outputTokens += result.totalUsage.outputTokens ?? 0
    const cost = Number((result.providerMetadata?.gateway as { cost?: unknown } | undefined)?.cost)
    if (Number.isFinite(cost)) costUsd += cost
    else costKnown = false
    if (result.response.modelId) servedBy = result.response.modelId

    messages.push(...result.response.messages)

    const calls: LlmToolCall[] = result.toolCalls.map(c => ({
      id: c.toolCallId,
      name: c.toolName,
      args: (c.input && typeof c.input === 'object' ? c.input : {}) as Record<string, unknown>,
    }))
    pending = calls
    if (calls.length > 0 && !final) return { type: 'calls', calls }
    return { type: 'text', text: result.text.trim() }
  }

  return {
    async start(userTurn) {
      // imageParts (formato do @google/genai) não se aplica aqui: o orquestrador
      // não manda imagem no primeiro turno; a visão roda nas tools.
      messages.push({ role: 'user', content: userTurn })
      return generate(false)
    },
    async continueWithToolResults(results, o) {
      // Todo pedido de tool precisa de resposta, senão a OpenAI recusa o turno.
      // O orquestrador executa no máximo 4 por passo; o resto recebe aviso.
      const byId = new Map(results.map(r => [r.call.id, r.output]))
      const content: ToolResultPart[] = pending.map(call => ({
        type: 'tool-result',
        toolCallId: call.id ?? '',
        toolName: call.name,
        output: { type: 'json', value: toJsonValue(byId.has(call.id) ? byId.get(call.id) : NOT_RUN) },
      }))
      if (content.length) messages.push({ role: 'tool', content })
      pending = []
      return generate(o?.final === true)
    },
    usage: () => ({ ...usage, ...(costKnown ? { costUsd } : {}) }),
    modelId: () => servedBy,
  }
}
