import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Corrida Vertex × fal com o relógio simulado. Caso real (render 2a50e84b,
// 09/12): o Vertex travou, o fal do hedge (45 s) entregou aos 66 s e, aos
// 75 s, o stall da tentativa 1 abria a tentativa 2 no Vertex — paga e sem uso.

const mocks = vi.hoisted(() => ({ generateContent: vi.fn(), subscribe: vi.fn() }))
vi.mock('@google/genai', async importOriginal => {
  const actual = await importOriginal<typeof import('@google/genai')>()
  return { ...actual, GoogleGenAI: class { models = { generateContent: mocks.generateContent } } }
})
vi.mock('@fal-ai/client', () => ({ fal: { config: vi.fn(), subscribe: mocks.subscribe } }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => { throw new Error('sem banco no teste') } }))

import { generateImage } from '@/lib/ai/image-provider'

const falImage = { data: { images: [{ url: 'https://fal.media/out.png', width: 1844, height: 2304 }] }, requestId: 'fal-1' }
const falAfter = (ms: number) => () => new Promise(resolve => setTimeout(() => resolve(falImage), ms))
const args = {
  falEndpoint: 'google/nano-banana-2.1/edit',
  falInput: { prompt: 'render', resolution: '2K', num_images: 1 },
  // Orçamento do Quasar 3.0 em 2K: GCP com 75% (112,5 s), hedge aos 45 s.
  timeoutMs: 150_000,
  context: 'render3/altair/2k',
  deliver: { kind: 'dataUrl' as const },
}

function png(width: number, height: number): string {
  const buf = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0)
  buf.writeUInt32BE(width, 16); buf.writeUInt32BE(height, 20)
  return buf.toString('base64')
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubEnv('IMAGE_PROVIDER_PRIMARY', 'gcp')
  vi.stubEnv('IMAGE_PROVIDER_FALLBACK', 'fal')
  vi.stubEnv('GOOGLE_VERTEX_PROJECT', 'test-project')
  vi.stubEnv('GOOGLE_APPLICATION_CREDENTIALS', 'test-credentials.json')
  // Vertex travado: a chamada nunca volta.
  mocks.generateContent.mockReset().mockImplementation(() => new Promise(() => {}))
  mocks.subscribe.mockReset()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('corrida Vertex × fal', () => {
  it('não abre tentativa nova no Vertex depois que o fal entregou', async () => {
    mocks.subscribe.mockImplementation(falAfter(21_000))
    const result = generateImage(args)
    await vi.advanceTimersByTimeAsync(66_000)
    const out = await result
    expect(out.provider).toBe('fal')
    expect(out.hedgeUsed).toBe(true)
    // Passa do stall da tentativa 1 (75 s) e do orçamento do GCP (112,5 s).
    await vi.advanceTimersByTimeAsync(120_000)
    expect(mocks.generateContent).toHaveBeenCalledTimes(1)
  })

  it('continua repetindo no Vertex enquanto o fal ainda não entregou', async () => {
    mocks.subscribe.mockImplementation(falAfter(50_000))
    const result = generateImage(args)
    await vi.advanceTimersByTimeAsync(76_000)
    expect(mocks.generateContent).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(20_000)
    expect((await result).provider).toBe('fal')
    await vi.advanceTimersByTimeAsync(120_000)
    expect(mocks.generateContent).toHaveBeenCalledTimes(2)
  })

  it('o Vertex que volta antes do fal segue vencendo, com a imagem final', async () => {
    mocks.generateContent.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve({
      responseId: 'vertex-1',
      candidates: [{ content: { parts: [{ inlineData: { data: png(1844, 2304), mimeType: 'image/png' } }] } }],
    }), 30_000)))
    const result = generateImage(args)
    await vi.advanceTimersByTimeAsync(30_000)
    const out = await result
    expect(out.provider).toBe('gcp')
    expect(out.images[0]).toMatchObject({ width: 1844, height: 2304 })
    expect(mocks.subscribe).not.toHaveBeenCalled()
  })
})
