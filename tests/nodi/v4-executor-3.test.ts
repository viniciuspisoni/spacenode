// Executor do Nodi no 3.0: a imagem é copiada para a área que a rota aceita e
// a rota do PRÓPRIO módulo é chamada com os cookies do usuário (débito,
// estorno e Histórico ficam com ela). Falha antes da rota = nada cobrado.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ExecIntent } from '@/lib/nodi/v3/intents'

const mock = vi.hoisted(() => ({
  stageRender3: vi.fn(),
  stageUpscale3: vi.fn(),
}))
vi.mock('@/lib/nodi/v3/sources', () => ({
  stageRender3Source: mock.stageRender3,
  stageUpscale3Source: mock.stageUpscale3,
}))
vi.mock('@/lib/storage/signed', () => ({
  signStorageUrls: async (_admin: unknown, urls: string[]) => urls.map(u => `${u}?assinada`),
}))

import { executeIntent } from '@/lib/nodi/v4/executor'

const env = { origin: 'https://spacenode.test', cookie: 'sb=sessao', admin: {} as SupabaseClient }
const fetchMock = vi.fn()

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function lastCall() {
  const [url, init] = fetchMock.mock.calls.at(-1)!
  return { url: String(url), init: init as RequestInit, body: JSON.parse(String((init as RequestInit).body)) }
}

const render3: ExecIntent = {
  v: 1, userId: 'u1', action: 'render3', cost: 20, exp: Date.now() + 60_000,
  params: { sourceUrl: 'https://test.supabase.co/print', engine: 'rigel', projectType: 'interior', light: 'dia', sceneText: 'luz suave' },
}
const upscale3: ExecIntent = {
  v: 1, userId: 'u1', action: 'upscale3', cost: 10, exp: Date.now() + 60_000,
  params: { sourceUrl: 'https://test.supabase.co/resultado', factor: 4 },
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  mock.stageRender3.mockResolvedValue('https://test.supabase.co/u1/render3-source/1-abc.png')
  mock.stageUpscale3.mockResolvedValue('u1/upscale/source/1733400000000-abc123.png')
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('Renderizar 3.0 pelo Nodi', () => {
  it('copia o print e chama /api/render3 com a sessão do usuário; entrega as 2 opções', async () => {
    fetchMock.mockResolvedValue(reply(200, {
      outputs: [{ url: 'https://test.supabase.co/o1.png', renderId: 'r1', variant: 'base' }, { url: 'https://test.supabase.co/o2.png', renderId: 'r2', variant: 'v2' }],
      failed: 0, nodesCharged: 20, refunded: 0,
    }))
    const result = await executeIntent(env, render3)

    expect(mock.stageRender3).toHaveBeenCalledWith('u1', 'https://test.supabase.co/print')
    const call = lastCall()
    expect(call.url).toBe('https://spacenode.test/api/render3')
    expect((call.init.headers as Record<string, string>).cookie).toBe('sb=sessao')
    expect(call.body).toEqual({
      engine: 'rigel', light: 'dia', projectType: 'interior', sceneText: 'luz suave',
      inputUrl: 'https://test.supabase.co/u1/render3-source/1-abc.png',
    })
    expect(result.ok).toBe(true)
    expect(result.outputs).toEqual([
      { url: 'https://test.supabase.co/o1.png?assinada', renderId: 'r1' },
      { url: 'https://test.supabase.co/o2.png?assinada', renderId: 'r2' },
    ])
    expect(result.outputUrl).toBe('https://test.supabase.co/o1.png?assinada')
    expect(result.renderId).toBe('r1')
    expect(result.nodesCharged).toBe(20)
  })

  it('uma opção falhou: o débito informado já vem com o estorno', async () => {
    fetchMock.mockResolvedValue(reply(200, {
      outputs: [{ url: 'https://test.supabase.co/o1.png', renderId: 'r1' }], failed: 1, nodesCharged: 10, refunded: 10,
    }))
    const result = await executeIntent(env, render3)
    expect(result.outputs).toHaveLength(1)
    expect(result.nodesCharged).toBe(10)
  })

  it('cópia do print falhou: não chama a rota e avisa que nada foi cobrado', async () => {
    mock.stageRender3.mockRejectedValue(new Error('storage fora'))
    const result = await executeIntent(env, render3)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    expect(result.error).toContain('Nada foi debitado')
  })

  it('saldo insuficiente: repassa o 402 e a mensagem da rota', async () => {
    fetchMock.mockResolvedValue(reply(402, { error: 'Nodes insuficientes. Necessários: 20.' }))
    const result = await executeIntent(env, render3)
    expect(result).toMatchObject({ ok: false, status: 402, error: 'Nodes insuficientes. Necessários: 20.' })
  })

  it('todas as opções falharam (502 com estorno total)', async () => {
    fetchMock.mockResolvedValue(reply(502, { error: 'Não conseguimos gerar agora. Seus nodes foram devolvidos. Tente de novo.', refunded: 20 }))
    const result = await executeIntent(env, render3)
    expect(result).toMatchObject({ ok: false, status: 502 })
    expect(result.error).toContain('devolvidos')
  })
})

describe('Ampliar 3.0 pelo Nodi', () => {
  it('copia para a área do Ampliar e chama /api/upscale3 com a key e a escala', async () => {
    fetchMock.mockResolvedValue(reply(200, { url: 'https://test.supabase.co/amp.jpg', width: 8192, height: 4608, nodesCharged: 10 }))
    const result = await executeIntent(env, upscale3)

    expect(mock.stageUpscale3).toHaveBeenCalledWith(env.admin, 'u1', 'https://test.supabase.co/resultado')
    const call = lastCall()
    expect(call.url).toBe('https://spacenode.test/api/upscale3')
    expect(call.body).toEqual({ sourceKey: 'u1/upscale/source/1733400000000-abc123.png', factor: 4 })
    expect(result).toMatchObject({ ok: true, outputUrl: 'https://test.supabase.co/amp.jpg?assinada', renderId: null, nodesCharged: 10 })
  })

  it('imagem grande demais: 400 da rota, sem cobrança', async () => {
    fetchMock.mockResolvedValue(reply(400, { code: 'output_too_large', error: 'Esta imagem já tem 6.000 px no lado maior. Nenhum node foi cobrado.' }))
    const result = await executeIntent(env, upscale3)
    expect(result).toMatchObject({ ok: false, status: 400 })
    expect(result.error).toContain('Nenhum node foi cobrado')
  })

  it('rota fora do ar: avisa que nada foi debitado', async () => {
    fetchMock.mockRejectedValue(new Error('ECONNRESET'))
    const result = await executeIntent(env, upscale3)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('Nada foi debitado')
  })
})

describe('Renderizar clássico segue igual', () => {
  it('render → /api/generate, sem cópia de imagem', async () => {
    fetchMock.mockResolvedValue(reply(200, { outputUrl: 'https://test.supabase.co/c.png', renderRecord: { id: 'c1' } }))
    const result = await executeIntent(env, {
      v: 1, userId: 'u1', action: 'render', cost: 40, exp: Date.now() + 60_000,
      params: { inputUrl: 'https://test.supabase.co/in.jpg', projectType: 'interior', engine: 'vega', resolution: '2k' },
    })
    expect(lastCall().url).toBe('https://spacenode.test/api/generate')
    expect(mock.stageRender3).not.toHaveBeenCalled()
    expect(result).toMatchObject({ ok: true, outputUrl: 'https://test.supabase.co/c.png', renderId: 'c1' })
  })
})
