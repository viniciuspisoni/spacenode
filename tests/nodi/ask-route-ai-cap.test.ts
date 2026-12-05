// /api/nodi/ask com IA ligada: teto diário por usuário, telemetria de modelo e
// custo, e a volta para a base (sem erro) quando o teto acaba.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NodiAiProvider } from '@/lib/nodi/provider/types'

const m = vi.hoisted(() => ({
  cap: 40,
  aiAllowed: true,
  provider: null as NodiAiProvider | null,
  keys: [] as string[],
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u-synthetic' } } }) } }) }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }))
vi.mock('@/lib/nodi/flags', () => ({ isNodiEnabled: () => true, nodiAiDailyCap: () => m.cap }))
vi.mock('@/lib/nodi/provider', () => ({ resolveNodiProvider: () => m.provider }))
vi.mock('@/lib/nodi/telemetry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/nodi/telemetry')>()),
  logNodiEvent: vi.fn(),
}))
vi.mock('@/lib/rate-limit', () => ({
  rateLimit: vi.fn(async (_admin: unknown, key: string) => {
    m.keys.push(key)
    return { allowed: key.startsWith('nodi-ask-ai:') ? m.aiAllowed : true, count: 1 }
  }),
}))

import { POST } from '@/app/api/nodi/ask/route'
import { logNodiEvent, sanitizeClientEventMeta, sanitizeEventMeta } from '@/lib/nodi/telemetry'

const ask = (question: string) =>
  POST(new Request('https://synthetic.invalid/api/nodi/ask', { method: 'POST', body: JSON.stringify({ question, route: '/app/generate' }) }))

// pergunta que a busca por palavra-chave não casa: sem IA, vira answer_none
const UNMATCHED = 'zzqx wvut plorf'

const fakeProvider = (): NodiAiProvider => ({
  id: 'gateway',
  answer: vi.fn(async () => ({ text: 'Resposta da IA.', confidence: 'high' as const, needsSupport: false, model: 'openai/gpt-6-luna', costUsd: 0.0003 })),
})

const events = () => vi.mocked(logNodiEvent).mock.calls.map(c => c[1])

beforeEach(() => {
  m.cap = 40
  m.aiAllowed = true
  m.provider = fakeProvider()
  m.keys.length = 0
  vi.mocked(logNodiEvent).mockClear()
})

describe('ajuda com IA e teto diário', () => {
  it('dentro do teto: responde com IA e registra modelo e custo', async () => {
    const res = await ask(UNMATCHED)
    const body = await res.json()
    expect(body.answer).toMatchObject({ text: 'Resposta da IA.', source: 'ai' })
    expect(m.keys).toContain('nodi-ask-ai:u-synthetic')
    const ai = events().find(e => e.event === 'answer_ai')
    expect(ai?.meta).toMatchObject({ provider: 'gateway', model: 'openai/gpt-6-luna', cost_usd: 0.0003 })
  })

  it('passou do teto: não chama a IA e cai na base sem erro', async () => {
    m.aiAllowed = false
    const res = await ask(UNMATCHED)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.answer.source).toBe('none')
    expect(m.provider?.answer).not.toHaveBeenCalled()
    expect(events().find(e => e.event === 'answer_none')?.meta).toEqual({ ai_capped: true })
  })

  it('teto 0 desliga a IA sem gastar contador', async () => {
    m.cap = 0
    await ask(UNMATCHED)
    expect(m.provider?.answer).not.toHaveBeenCalled()
    expect(m.keys).not.toContain('nodi-ask-ai:u-synthetic')
  })

  it('sem provedor: nem conta o teto nem marca ai_capped', async () => {
    m.provider = null
    await ask(UNMATCHED)
    expect(m.keys).not.toContain('nodi-ask-ai:u-synthetic')
    expect(events().find(e => e.event === 'answer_none')?.meta).toEqual({})
  })
})

describe('telemetria de modelo', () => {
  it('o servidor grava nível, custo e teto; o painel não consegue forjar', () => {
    const meta = { tier: 'brain', cost_usd: 0.0047, ai_capped: true, model: 'openai/gpt-6.2-sol' }
    expect(sanitizeEventMeta(meta)).toEqual(meta)
    expect(sanitizeClientEventMeta(meta)).toEqual({})
  })
})
