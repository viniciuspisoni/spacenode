import { afterEach, describe, expect, it, vi } from 'vitest'

// Modelo e região do Gemini de texto/visão (lib/gemini.ts). O 2.5 Flash saiu do
// ciclo de vida em out–dez/2026; o 3.8 Flash só existe no endpoint global do
// Vertex. Errar a região faz o Vertex dar 404 e a chamada cair na API direta,
// que leva 26–33 s e estoura o teto de 15 s do briefing.

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('GEMINI_MODEL', () => {
  it('é o 3.8 Flash por padrão', async () => {
    vi.stubEnv('GEMINI_TEXT_MODEL', '')
    const { GEMINI_MODEL } = await import('@/lib/gemini')
    expect(GEMINI_MODEL).toBe('gemini-3.8-flash')
  })

  it('aceita troca por env (rollback sem código)', async () => {
    vi.stubEnv('GEMINI_TEXT_MODEL', ' gemini-2.5-flash ')
    const { GEMINI_MODEL } = await import('@/lib/gemini')
    expect(GEMINI_MODEL).toBe('gemini-2.5-flash')
  })
})

describe('geminiVertexLocation', () => {
  it('manda os 3.x para o endpoint global', async () => {
    vi.stubEnv('GEMINI_VERTEX_LOCATION', '')
    const { geminiVertexLocation } = await import('@/lib/gemini')
    expect(geminiVertexLocation('gemini-3.8-flash')).toBe('global')
    expect(geminiVertexLocation('gemini-3.5-flash-lite')).toBe('global')
  })

  it('mantém o 2.5 em us-central1, o mais rápido para ele', async () => {
    vi.stubEnv('GEMINI_VERTEX_LOCATION', '')
    const { geminiVertexLocation } = await import('@/lib/gemini')
    expect(geminiVertexLocation('gemini-2.5-flash')).toBe('us-central1')
  })

  it('respeita GEMINI_VERTEX_LOCATION quando definida', async () => {
    vi.stubEnv('GEMINI_VERTEX_LOCATION', 'europe-west4')
    const { geminiVertexLocation } = await import('@/lib/gemini')
    expect(geminiVertexLocation('gemini-3.8-flash')).toBe('europe-west4')
  })
})
