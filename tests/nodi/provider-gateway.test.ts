// Provedor da ajuda via AI Gateway (GPT-6 Luna): base inteira no sistema,
// mesmas regras duras do Gemini, retenção zero, raciocínio low e reserva.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import {
  NODI_HELP_TIMEOUT_MS, createGatewayNodiProvider, nodiHelpGatewaySystem, nodiHelpKbDigest,
} from '@/lib/nodi/provider/gateway'
import { NODI_HELP_SYSTEM_PROMPT } from '@/lib/nodi/provider/shared'
import { resolveNodiProvider } from '@/lib/nodi/provider'
import { GATEWAY_MIN_OUTPUT_TOKENS, NODI_V2_GATEWAY_MODELS } from '@/lib/nodi/v2/llm-gateway'
import { KB_ENTRIES } from '@/lib/nodi/knowledge/entries'
import { deriveNodiContext } from '@/lib/nodi/context'
import type { NodiProviderInput } from '@/lib/nodi/provider/types'

const usage = { inputTokens: { total: 4000, noCache: 400, cacheRead: 3600, cacheWrite: undefined }, outputTokens: { total: 60, text: 60, reasoning: undefined } }

const jsonResult = (payload: Record<string, unknown>, cost: string | null = '0.0002', modelId = 'openai/gpt-6-luna') => ({
  content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
  finishReason: { unified: 'stop' as const, raw: undefined },
  usage,
  warnings: [],
  ...(cost ? { providerMetadata: { gateway: { cost } } } : {}),
  response: { modelId },
})

const input = (question: string): NodiProviderInput => ({
  question,
  context: deriveNodiContext('/app/generate'),
  history: [{ role: 'user', text: 'oi', at: 1 }],
  kbCandidates: [],
})

afterEach(() => { vi.unstubAllEnvs() })

describe('provedor da ajuda via Gateway', () => {
  it('manda a base inteira no sistema, a pergunta no usuário e as opções do bench', async () => {
    const model = new MockLanguageModelV4({ doGenerate: [jsonResult({ resposta: 'No Renderizar, escolha o motor e gere.', confianca: 'alta', encaminhar_suporte: false })] })
    const result = await createGatewayNodiProvider({ languageModel: model }).answer(input('como faço pra começar uma imagem?'))

    expect(result).toEqual({
      text: 'No Renderizar, escolha o motor e gere.',
      confidence: 'high',
      needsSupport: false,
      model: 'openai/gpt-6-luna',
      costUsd: 0.0002,
    })

    const call = model.doGenerateCalls[0]
    expect(call.providerOptions?.gateway).toEqual({ zeroDataRetention: true, models: NODI_V2_GATEWAY_MODELS.fast.fallbacks })
    expect(call.reasoning).toBe('low')
    expect(call.maxOutputTokens).toBe(GATEWAY_MIN_OUTPUT_TOKENS)
    expect(call.responseFormat).toMatchObject({ type: 'json' })

    const system = call.prompt[0]
    expect(system.role).toBe('system')
    const systemText = String(system.content)
    expect(systemText.startsWith(NODI_HELP_SYSTEM_PROMPT)).toBe(true)
    for (const entry of KB_ENTRIES) expect(systemText).toContain(entry.title)

    const user = JSON.stringify(call.prompt.slice(1))
    expect(user).toContain('como faço pra começar uma imagem?')
    expect(user).toContain('(nenhuma entrada casou com a pergunta)')
  })

  it('o prefixo do sistema é igual em toda chamada (cache de prompt)', () => {
    expect(nodiHelpGatewaySystem()).toBe(nodiHelpGatewaySystem())
    expect(nodiHelpKbDigest().match(/^\[[^\]]+\] /gm)).toHaveLength(KB_ENTRIES.length)
  })

  it('confiança baixa encaminha ao suporte; custo ausente não vira zero', async () => {
    const model = new MockLanguageModelV4({ doGenerate: [jsonResult({ resposta: 'A base não cobre isso.', confianca: 'baixa', encaminhar_suporte: false }, null, 'anthropic/claude-haiku-5.5')] })
    const result = await createGatewayNodiProvider({ languageModel: model }).answer(input('vocês fazem projeto executivo?'))
    expect(result.confidence).toBe('low')
    expect(result.needsSupport).toBe(true)
    expect(result.model).toBe('anthropic/claude-haiku-5.5')
    expect(result).not.toHaveProperty('costUsd')
  })

  it('resposta vazia vira erro (a rota cai na base)', async () => {
    const model = new MockLanguageModelV4({ doGenerate: [jsonResult({ resposta: '  ', confianca: 'media', encaminhar_suporte: false })] })
    await expect(createGatewayNodiProvider({ languageModel: model }).answer(input('?'))).rejects.toThrow('Resposta vazia')
  })

  it('modelo trocado por env vai sem reserva', async () => {
    vi.stubEnv('NODI_V2_GATEWAY_FAST_MODEL', 'meta/muse-ember')
    const model = new MockLanguageModelV4({ doGenerate: [jsonResult({ resposta: 'ok, resposta.', confianca: 'media', encaminhar_suporte: false })] })
    await createGatewayNodiProvider({ languageModel: model }).answer(input('qual a diferença entre os motores?'))
    expect(model.doGenerateCalls[0].providerOptions?.gateway).toEqual({ zeroDataRetention: true })
  })

  it('NODI_AI_PROVIDER=gateway escolhe este provedor; vazio segue sem IA', () => {
    vi.stubEnv('NODI_AI_PROVIDER', 'gateway')
    expect(resolveNodiProvider()?.id).toBe('gateway')
    vi.stubEnv('NODI_AI_PROVIDER', '')
    expect(resolveNodiProvider()).toBeNull()
  })

  it('prazo da ajuda folgado para o Luna', () => {
    expect(NODI_HELP_TIMEOUT_MS).toBeGreaterThanOrEqual(12_000)
  })
})
