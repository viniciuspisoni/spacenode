import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Nano Banana 3 no Vertex: o modelo responde 400 a `seed` e a `temperature`
// (09/12/2026). O image-provider não pode mandar nenhum dos dois, e o fal
// continua de reserva. O Nano Banana 2.1 segue recebendo os dois campos.

const mocks = vi.hoisted(() => ({ generateContent: vi.fn(), subscribe: vi.fn() }))
vi.mock('@google/genai', async importOriginal => {
  const actual = await importOriginal<typeof import('@google/genai')>()
  return { ...actual, GoogleGenAI: class { models = { generateContent: mocks.generateContent } } }
})
vi.mock('@fal-ai/client', () => ({ fal: { config: vi.fn(), subscribe: mocks.subscribe } }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => { throw new Error('sem banco no teste') } }))

import { generateImage } from '@/lib/ai/image-provider'

function png(width: number, height: number): string {
  const buf = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0)
  buf.writeUInt32BE(width, 16); buf.writeUInt32BE(height, 20)
  return buf.toString('base64')
}
const vertexImage = { candidates: [{ content: { parts: [{ inlineData: { data: png(2720, 1530), mimeType: 'image/png' } }] } }] }
const args = (endpoint: string) => ({
  falEndpoint: endpoint,
  falInput: { prompt: 'render', resolution: '2K', thinking_level: 'medium', num_images: 1, seed: 42 },
  timeoutMs: 150_000,
  context: 'render3/quasar35/2k',
  deliver: { kind: 'dataUrl' as const },
})
const sentConfig = () => mocks.generateContent.mock.calls[0][0].config as Record<string, unknown>

beforeEach(() => {
  for (const k of ['log', 'warn', 'error'] as const) vi.spyOn(console, k).mockImplementation(() => {})
  vi.stubEnv('IMAGE_PROVIDER_PRIMARY', 'gcp')
  vi.stubEnv('IMAGE_PROVIDER_FALLBACK', 'fal')
  vi.stubEnv('GOOGLE_VERTEX_PROJECT', 'test-project')
  vi.stubEnv('GOOGLE_APPLICATION_CREDENTIALS', 'test-credentials.json')
  mocks.generateContent.mockReset().mockResolvedValue(vertexImage)
  mocks.subscribe.mockReset()
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('Nano Banana 3 no image-provider', () => {
  it('vai ao Vertex com raciocínio medium, sem seed e sem temperature', async () => {
    const out = await generateImage(args('google/nano-banana-3/edit'))
    expect(out).toMatchObject({ provider: 'gcp', providerModel: 'gemini-nano-banana-3' })
    expect(sentConfig()).not.toHaveProperty('seed')
    expect(sentConfig()).not.toHaveProperty('temperature')
    expect(sentConfig()).toMatchObject({ thinkingConfig: { thinkingLevel: 'MEDIUM' }, imageConfig: { imageSize: '2K' } })
    expect(mocks.subscribe).not.toHaveBeenCalled()
  })

  it('o Nano Banana 2.1 continua recebendo seed e temperature', async () => {
    await generateImage(args('google/nano-banana-2.1/edit'))
    expect(sentConfig()).toMatchObject({ seed: 42, temperature: 0.2 })
  })

  it('erro definitivo no Vertex cai no fal, no mesmo endpoint', async () => {
    mocks.generateContent.mockRejectedValue(Object.assign(new Error('permission denied'), { status: 403 }))
    mocks.subscribe.mockResolvedValue({ data: { images: [{ url: 'https://fal.media/out.png', width: 2752, height: 1536 }] }, requestId: 'fal-1' })
    const out = await generateImage(args('google/nano-banana-3/edit'))
    expect(out).toMatchObject({ provider: 'fal', fallbackUsed: true })
    expect(mocks.subscribe.mock.calls[0][0]).toBe('google/nano-banana-3/edit')
  })
})
