// Quasar 3.5 (Nano Banana 3) atrás de RENDER3_QUASAR35_ENABLED: desligada, nada
// muda; ligada, ele ocupa o lugar do Quasar 3.0 no seletor, pelo mesmo preço.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'

const m = vi.hoisted(() => ({
  rpc: vi.fn(async () => ({ error: null })),
  generate: vi.fn<(args: Record<string, unknown>) => Promise<Record<string, unknown>>>(async () => ({
    images: [{ url: 'https://fal.example/out.png' }], requestId: 'req', provider: 'gcp', providerModel: 'x', fallbackUsed: false,
  })),
  inserted: [] as Array<Record<string, unknown>>,
  print: Buffer.from('img'),
}))

vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: () => {},
}))
vi.mock('@/lib/analytics/server', () => ({ trackServerEvent: async () => {} }))
vi.mock('@/lib/auth/request-user', () => ({ getRequestUser: async () => ({ user: { id: 'u1', email: 'a@b.c' } }) }))
vi.mock('@/lib/storage/fetch', () => ({ assertSafeFetchUrl: () => {}, fetchStorageBuffer: async () => m.print }))
vi.mock('@/lib/render3/exposure', () => ({ matchExposure: async () => ({ png: Buffer.from('png'), gamma: 1, before: 0.4, after: 0.4 }) }))
vi.mock('@/lib/billing/refund-nodes', () => ({ refundNodes: async () => {} }))
vi.mock('@/lib/workspaces/context', () => ({ getPayerId: async () => 'u1' }))
vi.mock('@/lib/ai/image-provider', () => ({
  generateImage: m.generate,
  uploadToStorage: async () => 'https://cdn.example/space-mestres/u1/renders/out.png',
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    rpc: m.rpc,
    from: (table: string) => {
      const b: Record<string, unknown> = {}
      for (const k of ['select', 'eq', 'in', 'limit']) b[k] = () => b
      b.insert = (row: Record<string, unknown>) => { if (table === 'renders') m.inserted.push(row); return b }
      b.maybeSingle = async () => ({ data: null, error: null })
      b.single = async () => ({ data: table === 'renders' ? { id: 'r1' } : { total_balance: 90 }, error: null })
      return b
    },
  }),
}))

import { POST } from '@/app/api/render3/route'
import { quasar35FlagOn } from '@/lib/render3/access'
import {
  RENDER3_ENGINES, RENDER3_ENGINE_ORDER, RENDER3_READ_USD, RENDER3_USD_PER_NODE_CAP,
  render3EngineOrder, render3Nodes, render3ShownEngine,
} from '@/lib/render3/config'
import { listStyles } from '@/lib/equipe/server'
import { engineDisplayLabel } from '@/lib/history/generation-detail'
import { isEngineFilterId } from '@/lib/history/filters'
import { buildKbAnswer, getKbEntry } from '@/lib/nodi/knowledge'
import { render3Catalog, resolveRender3Engine } from '@/lib/nodi/v3/modules3'

const flags = (render3: string, quasar35: string) => {
  vi.stubEnv('RENDER3_ENABLED', render3)
  vi.stubEnv('RENDER3_QUASAR35_ENABLED', quasar35)
}
const post = (engine: string, quality = '2k') => POST(new NextRequest('https://spacenode.test/api/render3', {
  method: 'POST',
  body: JSON.stringify({ engine, quality, light: 'original', inputUrl: 'https://cdn.example/space-mestres/u1/render3-source/a.png' }),
}))

beforeEach(() => {
  m.rpc.mockClear(); m.generate.mockClear(); m.inserted.length = 0; m.print = Buffer.from('img')
  vi.stubEnv('FAL_KEY', 'test')
  vi.stubGlobal('fetch', vi.fn(async () => new Response(Buffer.from('png'))))
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('chave do Quasar 3.5', () => {
  it('só liga com as duas chaves', () => {
    flags('1', ''); expect(quasar35FlagOn()).toBe(false)
    flags('', '1'); expect(quasar35FlagOn()).toBe(false)
    flags('1', '1'); expect(quasar35FlagOn()).toBe(true)
  })

  it('desligada, o seletor é o de hoje; ligada, ele troca de lugar com o Quasar 3.0', () => {
    expect(render3EngineOrder(false)).toEqual(RENDER3_ENGINE_ORDER)
    expect(render3EngineOrder(false)).not.toContain('quasar35')
    expect(render3EngineOrder(true)).toEqual(['rigel', 'antares', 'quasar35', 'sirius', 'vega3'])
  })
})

describe('preço do Quasar 3.5', () => {
  it('é o mesmo do Quasar 3.0 em 2K e em 4K, dentro da margem', () => {
    for (const q of ['2k', '4k'] as const) expect(render3Nodes('quasar35', q)).toBe(render3Nodes('altair', q))
    const { nodes, estUsdPerOption, uhd } = RENDER3_ENGINES.quasar35
    expect([nodes, uhd!.nodes]).toEqual([15, 30])
    expect(estUsdPerOption + RENDER3_READ_USD).toBeLessThanOrEqual(nodes * RENDER3_USD_PER_NODE_CAP)
    expect(uhd!.estUsdPerOption + RENDER3_READ_USD).toBeLessThanOrEqual(uhd!.nodes * RENDER3_USD_PER_NODE_CAP)
  })
})

describe('rota /api/render3', () => {
  it('recusa o motor com a chave desligada, sem cobrar nem gerar', async () => {
    flags('1', '')
    const res = await post('quasar35')
    expect(res.status).toBe(400)
    expect(m.rpc).not.toHaveBeenCalled()
    expect(m.generate).not.toHaveBeenCalled()
  })

  it('ligada: gera no Nano Banana 3, cobra 15 e grava nb3', async () => {
    flags('1', '1')
    const res = await post('quasar35')
    expect(res.status).toBe(200)
    expect(m.rpc).toHaveBeenCalledWith('consume_workspace_nodes', { user_id_input: 'u1', amount: 15 })
    const { falEndpoint, falInput } = m.generate.mock.calls[0][0] as { falEndpoint: string; falInput: Record<string, unknown> }
    expect(falEndpoint).toBe('google/nano-banana-3/edit')
    expect(falInput).toMatchObject({ resolution: '2K', thinking_level: 'medium' })
    expect(falInput).not.toHaveProperty('seed')
    expect(m.inserted).toHaveLength(1)
    expect(m.inserted[0]).toMatchObject({ engine: 'nb3', nodes_charged: 15, config_snapshot: { engine3: 'quasar35' } })
  })

  it('ligada: 4K cobra 30 e pede 4K', async () => {
    flags('1', '1')
    expect((await post('quasar35', '4k')).status).toBe(200)
    expect(m.rpc).toHaveBeenCalledWith('consume_workspace_nodes', { user_id_input: 'u1', amount: 30 })
    expect(m.generate.mock.calls[0][0]).toMatchObject({ falInput: { resolution: '4K' } })
  })

  it('mede a parede escura do print e a trava no prompt, só neste motor', async () => {
    flags('1', '1')
    // Forro e parede esquerda da mesma tinta; o resto do quadro é branco.
    const wall = (width: number, height: number) => ({ input: { create: { width, height, channels: 3 as const, background: '#5f5d59' } }, left: 0, top: 0 })
    m.print = await sharp({ create: { width: 600, height: 600, channels: 3, background: '#ffffff' } })
      .composite([wall(600, 120), wall(140, 420)]).png().toBuffer()
    const promptOf = async (engine: string) => {
      m.generate.mockClear()
      expect((await post(engine)).status).toBe(200)
      return (m.generate.mock.calls[0][0] as { falInput: { prompt: string } }).falInput.prompt
    }
    expect(await promptOf('quasar35')).toContain('dark grey #5f5d59')
    expect(m.inserted[0]).toMatchObject({ config_snapshot: { darkFinishes: ['#5f5d59'] } })
    expect(await promptOf('altair')).not.toContain('SOURCE FINISHES')
    expect(m.inserted[1].config_snapshot).not.toHaveProperty('darkFinishes')
  })

  it('print ilegível para a medição não derruba a geração', async () => {
    flags('1', '1')
    expect((await post('quasar35')).status).toBe(200)
    expect(m.inserted[0].config_snapshot).not.toHaveProperty('darkFinishes')
  })

  it('o Quasar 3.0 segue aceito com a chave ligada (tela já aberta)', async () => {
    flags('1', '1')
    expect((await post('altair')).status).toBe(200)
    expect(m.inserted[0]).toMatchObject({ engine: 'nb21' })
  })
})

describe('estilos da equipe', () => {
  const admin = (engine: string | null) => {
    const b: Record<string, unknown> = {}
    for (const k of ['select', 'eq']) b[k] = () => b
    let orders = 0
    b.order = () => (++orders < 2 ? b : Promise.resolve({ data: [{ id: 's1', name: 'Padrão', light: 'original', fixtures: 'preserve', engine }], error: null }))
    return { from: () => b } as unknown as SupabaseClient
  }
  const engineOf = async (engine: string | null) => (await listStyles(admin(engine), 'w1')).styles[0].engine

  it('o estilo salvo com o motor que saiu usa o que entrou, e não o motor padrão', async () => {
    flags('1', '1')
    expect(await engineOf('altair')).toBe('quasar35')
    expect(await engineOf('rigel')).toBe('rigel')
    expect(await engineOf(null)).toBeNull()
  })

  it('desligar a chave desfaz a troca', async () => {
    flags('1', '')
    expect(await engineOf('quasar35')).toBe('altair')
    expect(await engineOf('altair')).toBe('altair')
    expect(render3ShownEngine('vega3', false)).toBe('vega3')
  })
})

describe('Histórico e Nodi', () => {
  it('o Histórico mostra o nome do produto', () => {
    expect(engineDisplayLabel('nb3')).toBe('Quasar 3.5')
    expect(engineDisplayLabel('nb21')).toBe('Quasar 3.0')
    expect(isEngineFilterId('nb3')).toBe(true)
  })

  it('o Nodi só cita o Quasar 3.5 com a chave ligada', () => {
    const answer = () => ['custo-renderizar', 'engines-diferenca', 'resolucao-qual'].map(id => buildKbAnswer(getKbEntry(id)!).text).join('\n')
    flags('1', '')
    expect(answer()).not.toContain('Quasar 3.5')
    expect(render3Catalog().motores.map(x => x.id)).toContain('altair')
    expect(resolveRender3Engine('Quasar 3.5')).toBeNull()

    flags('1', '1')
    expect(answer()).toContain('Quasar 3.5: 15 nodes · em 4K, 30 nodes')
    expect(answer()).not.toContain('Quasar 3.0')
    expect(render3Catalog().motores.map(x => x.id)).toEqual(['rigel', 'antares', 'quasar35', 'sirius', 'vega3'])
    expect(resolveRender3Engine('Quasar 3.5')).toBe('quasar35')
    expect(resolveRender3Engine('Quasar 3.0')).toBe('altair')
    // Sem número é o Quasar clássico, com ou sem a chave.
    expect(resolveRender3Engine('Quasar')).toBeNull()
  })
})
