// Planta 3.0 — fluxo local ponta a ponta pela rota real, com o portão
// geométrico DE VERDADE (sharp: ink score, mapa de bordas) e o prompt real.
// Simulados só o login, o banco e o provider de imagem — que aqui devolve
// plantas sintéticas (tests/fidelity/plan-fixtures): a 1ª tentativa move uma
// parede, a 2ª sai fiel. Prova que o portão reprova a 1ª, o retry leva o mapa
// de bordas, a entregue é a fiel e o clique cobra uma vez só.

import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { BASE, drawPlan } from '../fidelity/plan-fixtures'

const mocks = vi.hoisted(() => ({
  getRequestUser: vi.fn(), createAdminClient: vi.fn(), upload: vi.fn(), getPayerId: vi.fn(),
  refundNodes: vi.fn(), generateImage: vi.fn(), fetchStorageBuffer: vi.fn(), isInternalStaff: vi.fn(),
}))

vi.mock('@fal-ai/client', () => ({ fal: { config: vi.fn(), storage: { upload: mocks.upload } } }))
vi.mock('@/lib/auth/request-user', () => ({ getRequestUser: mocks.getRequestUser }))
vi.mock('@/lib/auth/privileged', () => ({ isInternalStaff: mocks.isInternalStaff }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }))
vi.mock('@/lib/workspaces/context', () => ({ getPayerId: mocks.getPayerId }))
vi.mock('@/lib/billing/refund-nodes', () => ({ refundNodes: mocks.refundNodes }))
vi.mock('@/lib/ai/image-provider', () => ({ generateImage: mocks.generateImage }))
vi.mock('@/lib/storage/fetch', () => ({ fetchStorageBuffer: mocks.fetchStorageBuffer }))

import { POST } from '@/app/api/apresentar/humanized-plan/route'
import { planta3Nodes } from '@/lib/planta3/config'

const SOURCE = 'https://v3.fal.media/files/original.png'
const EDGE = 'https://v3.fal.media/files/edge-map.png'
const MOVED = 'https://v3.fal.media/files/moved-wall.png'
const FAITHFUL = 'https://v3.fal.media/files/faithful.png'

describe('fluxo da Planta 3.0 com o portão de tinta real', () => {
  let rpc: ReturnType<typeof vi.fn>
  let insert: ReturnType<typeof vi.fn>
  let original: Buffer
  const savedFlag = process.env.PLANTA3_ENABLED

  beforeEach(async () => {
    vi.clearAllMocks()
    process.env.PLANTA3_ENABLED = '1'
    original = await drawPlan(BASE)
    const outputs: Record<string, Buffer> = {
      [MOVED]: await drawPlan({ ...BASE, humanize: true, partitionX: 0.66 }),
      [FAITHFUL]: await drawPlan({ ...BASE, humanize: true, floorTone: 120 }),
    }
    rpc = vi.fn().mockResolvedValue({ error: null })
    insert = vi.fn().mockReturnValue({ select: () => ({ single: async () => ({ data: { id: 'render-3' }, error: null }) }) })
    mocks.createAdminClient.mockReturnValue({
      rpc,
      from: vi.fn((t: string) => t === 'renders'
        ? { insert }
        : { select: () => ({ eq: () => ({ single: async () => ({ data: { total_balance: 75, plan_balance: 75, lumen_balance: 0 } }) }) }) }),
    })
    mocks.getRequestUser.mockResolvedValue({ user: { id: 'staff-1', email: 'equipe@spacenode.test' } })
    mocks.isInternalStaff.mockResolvedValue(true)
    mocks.getPayerId.mockResolvedValue('staff-1')
    mocks.upload.mockImplementation(async (f: File) => (f.name === 'edge-map.png' ? EDGE : SOURCE))
    mocks.fetchStorageBuffer.mockImplementation(async (url: string) => outputs[url])
    mocks.generateImage
      .mockResolvedValueOnce({ images: [{ url: MOVED, width: 1600, height: 1200 }], provider: 'ark', providerModel: 'seedream-5.5', requestId: 'a1', fallbackUsed: false, latencyMs: 41_000, errorMessage: null })
      .mockResolvedValueOnce({ images: [{ url: FAITHFUL, width: 1600, height: 1200 }], provider: 'ark', providerModel: 'seedream-5.5', requestId: 'a2', fallbackUsed: false, latencyMs: 44_000, errorMessage: null })
  })

  afterEach(() => {
    if (savedFlag === undefined) delete process.env.PLANTA3_ENABLED
    else process.env.PLANTA3_ENABLED = savedFlag
  })

  it('reprova a parede movida, refaz com o mapa de bordas e entrega a fiel, cobrando uma vez', async () => {
    const fd = new FormData()
    fd.append('image', new File([new Uint8Array(original)], 'planta.png', { type: 'image/png' }))
    fd.append('projectType', 'apartamento')
    fd.append('style', 'contemporaneo')
    fd.append('level', 'completo')
    fd.append('options', JSON.stringify({ addFurniture: true, addVegetation: true, applyFloorTextures: true, addSoftShadows: true, preserveLines: true, addRoomLabels: false }))
    fd.append('version', '3')
    fd.append('engine', 'seedream55')
    fd.append('expectedNodes', String(planta3Nodes('seedream55')))

    const res = await POST(new NextRequest('http://localhost/api/apresentar/humanized-plan', { method: 'POST', body: fd }))
    expect(res.status).toBe(200)
    const body = await res.json()

    // Entregou a 2ª (fiel), não a 1ª (parede movida).
    expect(body.url).toBe(FAITHFUL)
    expect(body.generation.attempts).toBe(2)
    const [a1, a2] = body.generation.attemptLog
    expect(a1.inkScore).toBeLessThan(0.55)
    expect(a2.inkScore).toBeGreaterThan(0.9)
    expect(a2.edgeMapUsed).toBe(true)
    expect(body.generation.ink_score).toBe(a2.inkScore)

    // O retry levou o mapa de bordas REAL (gerado do original) como imagem 2.
    expect(mocks.upload).toHaveBeenCalledTimes(2)
    const edgeFile = mocks.upload.mock.calls[1][0] as File
    expect(edgeFile.name).toBe('edge-map.png')
    expect(edgeFile.size).toBeGreaterThan(1000)
    expect(mocks.generateImage.mock.calls[1][0].falInput.image_urls).toEqual([SOURCE, EDGE])

    // Um débito, com o preço que a tela mostra; nada estornado.
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenCalledWith('consume_workspace_nodes', { user_id_input: 'staff-1', amount: planta3Nodes('seedream55') })
    expect(body.nodesCharged).toBe(planta3Nodes('seedream55'))
    expect(mocks.refundNodes).not.toHaveBeenCalled()

    // Histórico com o motor 3.0 e a trilha do portão.
    const row = insert.mock.calls[0][0]
    expect(row).toMatchObject({ engine: 'seedream55', output_url: FAITHFUL, nodes_charged: planta3Nodes('seedream55') })
    expect(row.config_snapshot.fidelity).toMatchObject({ gate: 'ink', min_score: 0.55, attempts: expect.any(Array) })
    expect(row.config_snapshot.fidelity.attempts).toHaveLength(2)
    // Opção desligada virou proibição no prompt enviado.
    expect(row.prompt).toContain('LABELS: add NO new text')
  })
})
