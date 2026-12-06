// Orquestrador com o Gateway: nível escolhido pela mensagem (Luna/Sol), resposta
// forçada quando o orçamento acaba e a resposta do último passo aproveitada.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CreateSessionOpts, LlmStep } from '@/lib/nodi/v2/llm'
import { runNodiV2 } from '@/lib/nodi/v2/orchestrator'
import { V2_LIMITS, resetBreakerForTests } from '@/lib/nodi/v2/budget'

const seen = vi.hoisted(() => ({ opts: [] as CreateSessionOpts[], finals: [] as boolean[] }))

// Modelo teimoso: só para de pedir tools quando a sessão manda responder.
vi.mock('@/lib/nodi/v2/llm', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/nodi/v2/llm')>()
  return {
    ...original,
    createNodiLlmSession: (opts: CreateSessionOpts) => {
      seen.opts.push(opts)
      const tools: LlmStep = { type: 'calls', calls: [{ id: 'c', name: 'consultar_contexto', args: {} }] }
      return {
        start: async (): Promise<LlmStep> => tools,
        continueWithToolResults: async (_r: unknown, o?: { final?: boolean }): Promise<LlmStep> => {
          seen.finals.push(o?.final === true)
          return o?.final ? { type: 'text', text: 'Resposta com o que eu já tinha.' } : tools
        },
        usage: () => ({ inputTokens: 10, outputTokens: 5, costUsd: 0.0007 }),
        modelId: () => 'openai/gpt-6.2-sol',
      }
    },
  }
})

function stubSupabase(): SupabaseClient {
  const chain: Record<string, unknown> = {}
  const self = () => chain
  Object.assign(chain, {
    from: self, select: self, eq: self, order: self, limit: self, upsert: self, insert: self,
    maybeSingle: async () => ({ data: null, error: null }),
    single: async () => ({ data: null, error: { message: 'stub' } }),
    then: undefined,
    rpc: async () => ({ data: 0, error: null }),
  })
  return chain as unknown as SupabaseClient
}

const input = (message: string) => ({
  supabase: stubSupabase(), admin: stubSupabase(), userId: 'u1', route: '/app/generate', message,
  history: [], attachment: null,
  capabilities: { v2: true, multimodal: false, memory: false, actions: false, execute: false },
})

afterEach(() => {
  resetBreakerForTests()
  vi.unstubAllEnvs()
  seen.opts.length = 0
  seen.finals.length = 0
})

describe('runNodiV2 com o Gateway', () => {
  it('no último passo pede resposta e aproveita o texto (antes caía no texto de limite)', async () => {
    vi.stubEnv('NODI_V2_PROVIDER', 'gateway')
    const answer = await runNodiV2(input('Preciso apresentar esse projeto pro cliente na sexta: três imagens e um vídeo curto. Me ajuda a planejar?'))
    expect(answer?.text).toBe('Resposta com o que eu já tinha.')
    expect(seen.finals).toHaveLength(V2_LIMITS.maxSteps)
    expect(seen.finals.at(-1)).toBe(true)
    expect(seen.finals.slice(0, -1).every(f => !f)).toBe(true)
    expect(seen.opts[0].tier).toBe('brain')
    expect(answer?.usage).toMatchObject({ model: 'openai/gpt-6.2-sol', tier: 'brain', costUsd: 0.0007 })
  })

  it('conta grátis fica no Luna mesmo pedindo plano', async () => {
    vi.stubEnv('NODI_V2_PROVIDER', 'gateway')
    await runNodiV2({ ...input('Me ajuda a planejar o cronograma de entrega do projeto?'), allowBrain: false })
    expect(seen.opts[0].tier).toBe('fast')
  })

  it('sem a flag: nível não aparece na telemetria', async () => {
    vi.stubEnv('NODI_V2_PROVIDER', '')
    const answer = await runNodiV2(input('o que consigo fazer aqui?'))
    expect(seen.opts[0].tier).toBe('fast')
    expect(answer?.usage?.tier).toBeUndefined()
  })
})
