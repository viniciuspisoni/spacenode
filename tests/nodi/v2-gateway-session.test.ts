// Sessão do copiloto via AI Gateway (Luna/Sol): mesmo contrato da sessão do
// Gemini, com retenção zero, raciocínio low, teto com folga, reserva do
// Gateway, resposta forçada no último passo e resultado para toda tool pedida.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import {
  GATEWAY_MIN_OUTPUT_TOKENS, NODI_V2_GATEWAY_MODELS, createGatewayNodiSession, gatewayModelFor,
} from '@/lib/nodi/v2/llm-gateway'
import { createNodiLlmSession, type LlmFunctionDecl } from '@/lib/nodi/v2/llm'
import { nodiV2Provider } from '@/lib/nodi/v2/flags'

const usage = { inputTokens: { total: 100, noCache: 100, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 20, text: 20, reasoning: undefined } }
const finish = (unified: 'stop' | 'tool-calls') => ({ unified, raw: undefined })

const call = (id: string, name: string, input: Record<string, unknown> = {}) =>
  ({ type: 'tool-call' as const, toolCallId: id, toolName: name, input: JSON.stringify(input) })

const callsResult = (calls: ReturnType<typeof call>[], cost: string | null = '0.0004') => ({
  content: calls, finishReason: finish('tool-calls'), usage, warnings: [],
  ...(cost ? { providerMetadata: { gateway: { cost } } } : {}),
  response: { modelId: 'openai/gpt-6-luna' },
})
const textResult = (text: string, cost: string | null = '0.0001') => ({
  content: [{ type: 'text' as const, text }], finishReason: finish('stop'), usage, warnings: [],
  ...(cost ? { providerMetadata: { gateway: { cost } } } : {}),
  response: { modelId: 'openai/gpt-6-luna' },
})

const TOOLS: LlmFunctionDecl[] = [
  { name: 'consultar_contexto', description: 'Lê a tela atual.', parametersJsonSchema: { type: 'object', properties: {} } },
  { name: 'montar_plano', description: 'Monta o plano.', parametersJsonSchema: { type: 'object', properties: { objetivo: { type: 'string' } } } },
]

const session = (model: MockLanguageModelV4, extra: Partial<Parameters<typeof createGatewayNodiSession>[0]> = {}) =>
  createGatewayNodiSession({ system: 'Você é o Nodi.', tools: TOOLS, maxOutputTokens: 900, turnTimeoutMs: 20_000, languageModel: model, ...extra })

afterEach(() => { vi.unstubAllEnvs() })

describe('sessão do Gateway', () => {
  it('pede tools com retenção zero, raciocínio low, teto com folga e reserva do Luna', async () => {
    const model = new MockLanguageModelV4({ doGenerate: [callsResult([call('c1', 'consultar_contexto')])] })
    const step = await session(model).start('Mensagem do usuário: o que faço aqui?')
    expect(step).toEqual({ type: 'calls', calls: [{ id: 'c1', name: 'consultar_contexto', args: {} }] })
    const first = model.doGenerateCalls[0]
    expect(first.providerOptions?.gateway).toEqual({ zeroDataRetention: true, models: NODI_V2_GATEWAY_MODELS.fast.fallbacks })
    expect(first.reasoning).toBe('low')
    expect(first.maxOutputTokens).toBe(GATEWAY_MIN_OUTPUT_TOKENS)
    expect(first.toolChoice).toEqual({ type: 'auto' })
    expect(first.tools?.map(t => t.name)).toEqual(['consultar_contexto', 'montar_plano'])
    expect(first.prompt[0]).toMatchObject({ role: 'system', content: 'Você é o Nodi.' })
  })

  it('devolve os resultados, completa as tools que o orquestrador não rodou e termina em texto', async () => {
    const model = new MockLanguageModelV4({ doGenerate: [
      callsResult([call('c1', 'consultar_contexto'), call('c2', 'montar_plano', { objetivo: 'apresentar' })]),
      textResult('Plano pronto.'),
    ] })
    const s = session(model)
    const step = await s.start('Monte um plano')
    if (step.type !== 'calls') throw new Error('esperava tools')
    // o orquestrador rodou só a primeira
    const next = await s.continueWithToolResults([{ call: step.calls[0], output: { tela: 'Renderizar' } }])
    expect(next).toEqual({ type: 'text', text: 'Plano pronto.' })
    const toolMsg = model.doGenerateCalls[1].prompt.find(m => m.role === 'tool')
    expect(toolMsg?.content).toEqual([
      expect.objectContaining({ type: 'tool-result', toolCallId: 'c1', output: { type: 'json', value: { tela: 'Renderizar' } } }),
      expect.objectContaining({ type: 'tool-result', toolCallId: 'c2', output: { type: 'json', value: expect.objectContaining({ erro: expect.stringContaining('não executada') }) } }),
    ])
  })

  it('último passo: tools desligadas e a resposta sai em texto', async () => {
    const model = new MockLanguageModelV4({ doGenerate: [callsResult([call('c1', 'consultar_contexto')]), textResult('Com o que tenho: use o Renderizar.')] })
    const s = session(model)
    const step = await s.start('oi')
    if (step.type !== 'calls') throw new Error('esperava tools')
    const last = await s.continueWithToolResults([{ call: step.calls[0], output: { erro: 'limite' } }], { final: true })
    expect(last).toEqual({ type: 'text', text: 'Com o que tenho: use o Renderizar.' })
    expect(model.doGenerateCalls[1].toolChoice).toEqual({ type: 'none' })
  })

  it('soma tokens e custo do Gateway; custo some quando alguma chamada não informa', async () => {
    const model = new MockLanguageModelV4({ doGenerate: [callsResult([call('c1', 'consultar_contexto')], '0.0004'), textResult('ok', '0.0001')] })
    const s = session(model)
    const step = await s.start('oi')
    if (step.type !== 'calls') throw new Error('esperava tools')
    await s.continueWithToolResults([{ call: step.calls[0], output: {} }])
    expect(s.usage()).toEqual({ inputTokens: 200, outputTokens: 40, costUsd: expect.closeTo(0.0005, 8) })
    expect(s.modelId()).toBe('openai/gpt-6-luna')

    const partial = new MockLanguageModelV4({ doGenerate: [textResult('ok', null)] })
    const p = session(partial)
    await p.start('oi')
    expect(p.usage()).toEqual({ inputTokens: 100, outputTokens: 20 })
  })

  it('cérebro usa o Sol com reserva Sonnet; modelo trocado por env vai sem reserva', async () => {
    expect(gatewayModelFor('brain')).toBe('openai/gpt-6.2-sol')
    const brain = new MockLanguageModelV4({ doGenerate: [textResult('plano')] })
    await session(brain, { tier: 'brain' }).start('planeje')
    expect(brain.doGenerateCalls[0].providerOptions?.gateway).toEqual({ zeroDataRetention: true, models: ['anthropic/claude-sonnet-5.5'] })

    vi.stubEnv('NODI_V2_GATEWAY_FAST_MODEL', 'anthropic/claude-haiku-5.5')
    expect(gatewayModelFor('fast')).toBe('anthropic/claude-haiku-5.5')
    const swapped = new MockLanguageModelV4({ doGenerate: [textResult('oi')] })
    await session(swapped).start('oi')
    expect(swapped.doGenerateCalls[0].providerOptions?.gateway).toEqual({ zeroDataRetention: true })
  })
})

describe('flag do provedor', () => {
  it('desligada por padrão; só "gateway" liga', () => {
    vi.stubEnv('NODI_V2_PROVIDER', '')
    expect(nodiV2Provider()).toBe('gemini')
    vi.stubEnv('NODI_V2_PROVIDER', 'openai')
    expect(nodiV2Provider()).toBe('gemini')
    vi.stubEnv('NODI_V2_PROVIDER', ' Gateway ')
    expect(nodiV2Provider()).toBe('gateway')
  })

  it('createNodiLlmSession escolhe o Gateway só com a flag', () => {
    vi.stubEnv('NODI_V2_PROVIDER', 'gateway')
    expect(createNodiLlmSession({ system: 's', tools: TOOLS, maxOutputTokens: 900, turnTimeoutMs: 1000 }).modelId()).toBe('openai/gpt-6-luna')
    vi.stubEnv('NODI_V2_PROVIDER', '')
    vi.stubEnv('NODI_V2_MODEL', 'gemini-3.8-flash')
    expect(createNodiLlmSession({ system: 's', tools: TOOLS, maxOutputTokens: 900, turnTimeoutMs: 1000 }).modelId()).toBe('gemini-3.8-flash')
  })
})
