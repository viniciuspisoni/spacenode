// ── Provedor da ajuda via Vercel AI Gateway (GPT-6 Luna) ─────────────────────
//
// NODI_AI_PROVIDER=gateway liga. É o passo 1 do estudo do assistente do 3.0
// (docs/ASSISTENTE-3.0-ESTUDO-2026-12.md): a ajuda de todo usuário logado
// deixa de cair em "não tenho uma resposta segura" quando a busca na base não
// acha nada (100% das perguntas de clientes em 120 dias até 04/12).
//
// Diferença para o Gemini: além das entradas que casaram com a pergunta, o
// modelo recebe a BASE INTEIRA como prefixo fixo do sistema. A busca por
// palavra-chave erra perguntas escritas de outro jeito; com a base inteira, o
// modelo acha a entrada certa sozinho e continua sem inventar (mesmas regras
// duras de ./shared). O prefixo é igual em toda chamada, o que deixa o provedor
// reaproveitar o cache de prompt.
//
// Mesma configuração do copiloto (lib/nodi/v2/llm-gateway): retenção zero
// obrigatória, raciocínio low, teto de saída com folga, reserva automática
// (Muse Ember, Haiku 5.5) e NODI_V2_GATEWAY_FAST_MODEL para trocar o modelo.
// Qualquer erro sobe e a rota cai na resposta determinística da base.

import { Output, generateText, jsonSchema, type LanguageModel } from 'ai'
import { GATEWAY_MIN_OUTPUT_TOKENS, NODI_V2_GATEWAY_MODELS, gatewayModelFor } from '../v2/llm-gateway'
import { buildKbAnswer } from '../knowledge'
import { KB_ENTRIES } from '../knowledge/entries'
import { NODI_HELP_SYSTEM_PROMPT, buildNodiHelpUserPrompt, toNodiProviderResult, type NodiHelpPayload } from './shared'
import type { NodiAiProvider, NodiProviderInput, NodiProviderResult } from './types'

/** O raciocínio low do Luna responde em ~3 s; o Gemini da ajuda tinha 12 s. */
export const NODI_HELP_TIMEOUT_MS = 15_000

/** Mesmo formato que o prompt descreve; todos os campos obrigatórios (saída estrita da OpenAI). */
const OUTPUT_SCHEMA: Parameters<typeof jsonSchema>[0] = {
  type: 'object',
  additionalProperties: false,
  required: ['resposta', 'confianca', 'encaminhar_suporte'],
  properties: {
    resposta: { type: 'string' },
    confianca: { type: 'string', enum: ['alta', 'media', 'baixa'] },
    encaminhar_suporte: { type: 'boolean' },
  },
}

let kbDigest: string | null = null

/** A base inteira em texto, montada uma vez por processo (os números vêm de lib/plans e afins). */
export function nodiHelpKbDigest(): string {
  if (kbDigest === null) {
    kbDigest = KB_ENTRIES
      .map(entry => {
        const answer = buildKbAnswer(entry)
        return `[${answer.id}] ${answer.title}\n${answer.text}`
      })
      .join('\n\n')
  }
  return kbDigest
}

export function nodiHelpGatewaySystem(): string {
  return `${NODI_HELP_SYSTEM_PROMPT}

BASE DE CONHECIMENTO COMPLETA (vale como ENTRADAS DA BASE; use quando as entradas que casaram com a pergunta não bastarem):
${nodiHelpKbDigest()}`
}

export interface GatewayNodiProviderOpts {
  /** só para testes: modelo falso no lugar do Gateway */
  languageModel?: LanguageModel
}

export function createGatewayNodiProvider(opts: GatewayNodiProviderOpts = {}): NodiAiProvider {
  return {
    id: 'gateway',
    async answer(input: NodiProviderInput): Promise<NodiProviderResult> {
      const modelId = gatewayModelFor('fast')
      // Reserva só para o modelo padrão; um modelo trocado por env vai sozinho.
      const fallbacks = modelId === NODI_V2_GATEWAY_MODELS.fast.id ? NODI_V2_GATEWAY_MODELS.fast.fallbacks : []
      const result = await generateText({
        model: opts.languageModel ?? modelId,
        instructions: nodiHelpGatewaySystem(),
        prompt: buildNodiHelpUserPrompt(input),
        output: Output.object({ schema: jsonSchema<NodiHelpPayload>(OUTPUT_SCHEMA) }),
        reasoning: 'low',
        maxOutputTokens: GATEWAY_MIN_OUTPUT_TOKENS,
        providerOptions: {
          gateway: { zeroDataRetention: true, ...(fallbacks.length ? { models: fallbacks } : {}) },
          openai: { reasoningEffort: 'low' },
        },
        maxRetries: 1,
        timeout: NODI_HELP_TIMEOUT_MS,
      })
      const cost = Number((result.providerMetadata?.gateway as { cost?: unknown } | undefined)?.cost)
      return {
        ...toNodiProviderResult(result.output),
        model: result.response.modelId || modelId,
        ...(Number.isFinite(cost) ? { costUsd: cost } : {}),
      }
    },
  }
}

export const gatewayNodiProvider = createGatewayNodiProvider()
