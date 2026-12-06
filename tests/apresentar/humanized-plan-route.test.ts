// Rota /api/apresentar/humanized-plan — preço, saldo, estorno e o ramo 3.0.
//
// Tudo com provider e banco simulados (sem rede, sem custo). O que se prova:
//   • a rota debita EXATAMENTE o número que a tela mostra (2.x e 3.0);
//   • preço visto ≠ preço cobrado → 409 antes do débito;
//   • saldo insuficiente → 402 sem upload, sem geração e sem estorno;
//   • falha do provider depois do débito → estorno do valor inteiro;
//   • o 3.0 só existe com PLANTA3_ENABLED=1 E equipe; fora disso, 404 antes de
//     qualquer custo, e a 2.x segue igual;
//   • o retry do portão de tinta não cobra a mais, e retry que falha entrega a
//     melhor imagem sem estornar.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  getRequestUser: vi.fn(), createAdminClient: vi.fn(), downloadDirectUpload: vi.fn(),
  upload: vi.fn(), getPayerId: vi.fn(), refundNodes: vi.fn(), generateImage: vi.fn(),
  fetchStorageBuffer: vi.fn(), computeGeometryScore: vi.fn(), buildEdgeMapPng: vi.fn(),
  computeInkScore: vi.fn(), isInternalStaff: vi.fn(),
}))

vi.mock('@fal-ai/client', () => ({ fal: { config: vi.fn(), storage: { upload: mocks.upload } } }))
vi.mock('@/lib/auth/request-user', () => ({ getRequestUser: mocks.getRequestUser }))
vi.mock('@/lib/auth/privileged', () => ({ isInternalStaff: mocks.isInternalStaff }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }))
vi.mock('@/lib/storage/direct-upload', () => ({ DIRECT_UPLOAD_AREAS: { 'render-source': {} }, downloadDirectUpload: mocks.downloadDirectUpload }))
vi.mock('@/lib/workspaces/context', () => ({ getPayerId: mocks.getPayerId }))
vi.mock('@/lib/billing/refund-nodes', () => ({ refundNodes: mocks.refundNodes }))
vi.mock('@/lib/ai/image-provider', () => ({ generateImage: mocks.generateImage }))
vi.mock('@/lib/storage/fetch', () => ({ fetchStorageBuffer: mocks.fetchStorageBuffer }))
vi.mock('@/lib/ai/fidelity/geometry-score', () => ({ computeGeometryScore: mocks.computeGeometryScore, buildEdgeMapPng: mocks.buildEdgeMapPng }))
vi.mock('@/lib/ai/fidelity/ink-score', () => ({ computeInkScore: mocks.computeInkScore }))

import { POST } from '@/app/api/apresentar/humanized-plan/route'
import { APRESENTAR_TOOLS, apresentarToolNodes } from '@/lib/apresentar/config'
import { getNodesCost } from '@/lib/engines'
import { PLANTA3_ENGINES, PLANTA3_ENGINE_ORDER, planta3Nodes } from '@/lib/planta3/config'

const SOURCE_URL = 'https://v3.fal.media/files/source.png'
const EDGE_URL = 'https://v3.fal.media/files/edge.png'
const OUT_URL = 'https://example.supabase.co/storage/v1/object/public/space-mestres/user-1/apresentar/out.png'
const V2_PRICE = apresentarToolNodes(APRESENTAR_TOOLS.humanized_plan)

const ENV_KEYS = ['PLANTA3_ENABLED', 'PLANTA3_FIDELITY_GATE', 'PLANTA3_MAX_ATTEMPTS', 'PLANTA3_MIN_INK_SCORE', 'HUMANIZED_PLAN_FIDELITY_GATE'] as const
const savedEnv: Partial<Record<typeof ENV_KEYS[number], string | undefined>> = {}

function jsonRequest(extra: Record<string, unknown> = {}) {
  return new NextRequest('https://example.test/api/apresentar/humanized-plan', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sourceKey: 'owned-source-key', projectType: 'apartamento', style: 'imobiliario_premium', level: 'equilibrado',
      options: { addFurniture: true, addVegetation: true, applyFloorTextures: true, addSoftShadows: true, preserveLines: true, addRoomLabels: false },
      ...extra,
    }),
  })
}

async function formRequest(extra: Record<string, string> = {}) {
  const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: 'white' } }).png().toBuffer()
  const fd = new FormData()
  fd.append('image', new File([new Uint8Array(png)], 'planta.png', { type: 'image/png' }))
  fd.append('projectType', 'casa')
  fd.append('style', 'clean_tecnico')
  fd.append('level', 'leve')
  fd.append('options', JSON.stringify({ addFurniture: true, addVegetation: false, applyFloorTextures: true, addSoftShadows: false, preserveLines: true, addRoomLabels: true }))
  for (const [k, v] of Object.entries(extra)) fd.append(k, v)
  return new NextRequest('https://example.test/api/apresentar/humanized-plan', { method: 'POST', body: fd })
}

const genResult = (overrides: Record<string, unknown> = {}) => ({
  images: [{ url: OUT_URL, width: 2048, height: 1536 }], provider: 'fal', providerModel: 'x', requestId: 'req-1',
  fallbackUsed: false, latencyMs: 1000, errorMessage: null, ...overrides,
})

const ink = (score: number) => ({ score, lineRecall: score, worstRegionRecall: score, originalInkRatio: 0.02, aspectDelta: 0, analysisWidth: 1024, analysisHeight: 768 })

describe('rota da Planta Humanizada', () => {
  let rpc: ReturnType<typeof vi.fn>
  let insert: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    vi.clearAllMocks()
    for (const k of ENV_KEYS) { savedEnv[k] = process.env[k]; delete process.env[k] }
    const png = await sharp({ create: { width: 400, height: 300, channels: 3, background: 'white' } }).png().toBuffer()
    rpc = vi.fn().mockResolvedValue({ error: null })
    insert = vi.fn().mockReturnValue({ select: () => ({ single: async () => ({ data: { id: 'render-1' }, error: null }) }) })
    mocks.createAdminClient.mockReturnValue({
      rpc,
      from: vi.fn((table: string) => table === 'renders'
        ? { insert }
        : { select: () => ({ eq: () => ({ single: async () => ({ data: { total_balance: 500, plan_balance: 500, lumen_balance: 0 } }) }) }) }),
    })
    mocks.getRequestUser.mockResolvedValue({ user: { id: 'user-1', email: 'equipe@spacenode.test' } })
    mocks.isInternalStaff.mockResolvedValue(true)
    mocks.downloadDirectUpload.mockResolvedValue({ ok: true, buffer: png, mime: 'image/png' })
    mocks.upload.mockImplementation(async (f: File) => (f.name === 'edge-map.png' ? EDGE_URL : SOURCE_URL))
    mocks.getPayerId.mockResolvedValue('user-1')
    mocks.generateImage.mockResolvedValue(genResult())
    mocks.fetchStorageBuffer.mockResolvedValue(png)
    mocks.computeGeometryScore.mockResolvedValue({ score: 0.9 })
    mocks.buildEdgeMapPng.mockResolvedValue(png)
    mocks.computeInkScore.mockResolvedValue(ink(0.9))
  })

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k]
      else process.env[k] = savedEnv[k]
    }
  })

  describe('preço da 2.x (site e plugin)', () => {
    it('tela, catálogo e débito usam a mesma fonte: a tabela de motores', () => {
      // O defeito de 04/12: tela 20, rota 30.
      expect(APRESENTAR_TOOLS.humanized_plan.nodes).toBe(getNodesCost('vega', '2k'))
      expect(V2_PRICE).toBe(getNodesCost('vega', '2k'))
      expect(APRESENTAR_TOOLS.isometric.nodes).toBe(getNodesCost('vega', '2k'))
    })

    it('debita exatamente o preço da tela e devolve o mesmo número', async () => {
      const res = await POST(jsonRequest({ expectedNodes: V2_PRICE }))
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ nodesCharged: V2_PRICE })
      expect(rpc).toHaveBeenCalledWith('consume_workspace_nodes', { user_id_input: 'user-1', amount: V2_PRICE })
      expect(insert).toHaveBeenCalledWith(expect.objectContaining({ engine: 'vega', nodes_charged: V2_PRICE }))
      expect(mocks.refundNodes).not.toHaveBeenCalled()
    })

    it('preço visto diferente do cobrado → 409 sem débito nem geração', async () => {
      const res = await POST(jsonRequest({ expectedNodes: 20 }))
      expect(res.status).toBe(409)
      expect(await res.json()).toMatchObject({ nodes: V2_PRICE })
      expect(rpc).not.toHaveBeenCalled()
      expect(mocks.generateImage).not.toHaveBeenCalled()
    })

    it('sem expectedNodes (plugin) segue cobrando o preço da tabela', async () => {
      const res = await POST(jsonRequest())
      expect(res.status).toBe(200)
      expect(rpc).toHaveBeenCalledWith('consume_workspace_nodes', { user_id_input: 'user-1', amount: V2_PRICE })
    })

    it('saldo insuficiente → 402 com o preço, sem upload, geração ou estorno', async () => {
      rpc.mockResolvedValueOnce({ error: { code: 'P0001', message: 'saldo' } })
      const res = await POST(jsonRequest())
      expect(res.status).toBe(402)
      expect((await res.json()).error).toContain(String(V2_PRICE))
      expect(mocks.upload).not.toHaveBeenCalled()
      expect(mocks.generateImage).not.toHaveBeenCalled()
      expect(mocks.refundNodes).not.toHaveBeenCalled()
    })

    it('provider falha depois do débito → estorna o valor inteiro', async () => {
      mocks.generateImage.mockRejectedValueOnce(new Error('provider fora'))
      const res = await POST(jsonRequest())
      expect(res.status).toBe(500)
      expect(mocks.refundNodes).toHaveBeenCalledWith(expect.anything(), 'user-1', V2_PRICE, { module: 'apresentar/humanized-plan' })
      expect(insert).not.toHaveBeenCalled()
    })

    it('a 2.x continua no Vega em JPEG, sem o prompt nem o portão do 3.0', async () => {
      process.env.PLANTA3_ENABLED = '1'
      const res = await POST(await formRequest({ expectedNodes: String(V2_PRICE) }))
      expect(res.status).toBe(200)
      const args = mocks.generateImage.mock.calls[0][0]
      expect(args.falEndpoint).toBe('fal-ai/nano-banana-pro/edit')
      expect(args.falInput).toMatchObject({ resolution: '2K', output_format: 'jpeg' })
      expect(args.falInput.prompt).not.toContain('GEOMETRY LOCK')
      expect(mocks.computeInkScore).not.toHaveBeenCalled()
    })
  })

  describe('Planta 3.0 atrás de flag', () => {
    it('flag desligada → 404 mesmo para a equipe, sem baixar, cobrar ou gerar', async () => {
      const res = await POST(jsonRequest({ version: 3, engine: 'nb21' }))
      expect(res.status).toBe(404)
      expect(mocks.downloadDirectUpload).not.toHaveBeenCalled()
      expect(rpc).not.toHaveBeenCalled()
      expect(mocks.generateImage).not.toHaveBeenCalled()
    })

    it('flag ligada, usuário de fora da equipe → 404 (multipart também)', async () => {
      process.env.PLANTA3_ENABLED = '1'
      mocks.isInternalStaff.mockResolvedValue(false)
      expect((await POST(jsonRequest({ version: 3 }))).status).toBe(404)
      expect((await POST(await formRequest({ version: '3' }))).status).toBe(404)
      expect(rpc).not.toHaveBeenCalled()
    })

    it('motor fora do catálogo 3.0 → 400 sem débito', async () => {
      process.env.PLANTA3_ENABLED = '1'
      const res = await POST(jsonRequest({ version: 3, engine: 'quasar' }))
      expect(res.status).toBe(400)
      expect(rpc).not.toHaveBeenCalled()
    })

    it.each(PLANTA3_ENGINE_ORDER)('%s: debita o preço da tela, mesma resolução e mesmo prompt', async (engine) => {
      process.env.PLANTA3_ENABLED = '1'
      const price = planta3Nodes(engine)
      const res = await POST(await formRequest({ version: '3', engine, expectedNodes: String(price) }))
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body).toMatchObject({ version: 3, engine, nodesCharged: price, generation: { attempts: 1 } })
      expect(rpc).toHaveBeenCalledWith('consume_workspace_nodes', { user_id_input: 'user-1', amount: price })
      const args = mocks.generateImage.mock.calls[0][0]
      expect(args.falEndpoint).toBe(PLANTA3_ENGINES[engine].falEndpoint)
      expect(args.falInput).toMatchObject({ image_urls: [SOURCE_URL], output_format: 'png', num_images: 1 })
      expect(JSON.stringify(args.falInput)).toMatch(/2K/)
      expect(args.falInput.prompt).toContain('GEOMETRY LOCK')
      expect(insert).toHaveBeenCalledWith(expect.objectContaining({
        engine: PLANTA3_ENGINES[engine].dbEngine, nodes_charged: price,
        config_snapshot: expect.objectContaining({ planta3: true, engine3: engine }),
      }))
      expect(mocks.refundNodes).not.toHaveBeenCalled()
    })

    it('os três motores recebem exatamente o mesmo prompt', async () => {
      process.env.PLANTA3_ENABLED = '1'
      const prompts: string[] = []
      for (const engine of PLANTA3_ENGINE_ORDER) {
        mocks.generateImage.mockClear()
        await POST(jsonRequest({ version: 3, engine }))
        prompts.push(mocks.generateImage.mock.calls[0][0].falInput.prompt)
      }
      expect(new Set(prompts).size).toBe(1)
    })

    it('sem motor no pedido usa o padrão (o controle até a avaliação cega)', async () => {
      process.env.PLANTA3_ENABLED = '1'
      const res = await POST(jsonRequest({ version: 3 }))
      expect(await res.json()).toMatchObject({ engine: 'vega', nodesCharged: planta3Nodes('vega') })
    })

    it('preço visto diferente → 409 antes do débito', async () => {
      process.env.PLANTA3_ENABLED = '1'
      const res = await POST(jsonRequest({ version: 3, engine: 'seedream55', expectedNodes: V2_PRICE + 1 }))
      expect(res.status).toBe(409)
      expect(rpc).not.toHaveBeenCalled()
    })

    it('saldo insuficiente → 402 sem upload nem geração', async () => {
      process.env.PLANTA3_ENABLED = '1'
      rpc.mockResolvedValueOnce({ error: { code: 'P0001', message: 'saldo' } })
      const res = await POST(jsonRequest({ version: 3, engine: 'nb21' }))
      expect(res.status).toBe(402)
      expect((await res.json()).error).toContain(String(planta3Nodes('nb21')))
      expect(mocks.upload).not.toHaveBeenCalled()
      expect(mocks.generateImage).not.toHaveBeenCalled()
      expect(mocks.refundNodes).not.toHaveBeenCalled()
    })

    it('portão reprova a 1ª → retry com mapa de bordas, sem cobrar a mais; entrega a de maior score', async () => {
      process.env.PLANTA3_ENABLED = '1'
      mocks.computeInkScore.mockResolvedValueOnce(ink(0.3)).mockResolvedValueOnce(ink(0.8))
      const res = await POST(jsonRequest({ version: 3, engine: 'seedream55' }))
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.generation).toMatchObject({ attempts: 2, ink_score: 0.8 })
      expect(mocks.generateImage).toHaveBeenCalledTimes(2)
      const retry = mocks.generateImage.mock.calls[1][0]
      expect(retry.falInput.image_urls).toEqual([SOURCE_URL, EDGE_URL])
      expect(retry.falInput.prompt).toContain('STRUCTURAL CONSTRAINT MAP: image #2')
      expect(rpc).toHaveBeenCalledTimes(1)
      expect(rpc).toHaveBeenCalledWith('consume_workspace_nodes', { user_id_input: 'user-1', amount: planta3Nodes('seedream55') })
      // Custo estimado: 1ª no fal + 2ª com a imagem extra do mapa.
      expect(body.generation.est_usd).toBeCloseTo(0.0525 + 0.0645, 4)
    })

    it('retry que falha entrega a 1ª imagem e não estorna', async () => {
      process.env.PLANTA3_ENABLED = '1'
      mocks.computeInkScore.mockResolvedValueOnce(ink(0.3))
      mocks.generateImage.mockResolvedValueOnce(genResult()).mockRejectedValueOnce(new Error('timeout'))
      const res = await POST(jsonRequest({ version: 3, engine: 'nb21' }))
      expect(res.status).toBe(200)
      expect((await res.json()).generation).toMatchObject({ attempts: 1, ink_score: 0.3 })
      expect(mocks.refundNodes).not.toHaveBeenCalled()
    })

    it('todas as tentativas falham → estorno do valor inteiro do 3.0', async () => {
      process.env.PLANTA3_ENABLED = '1'
      mocks.generateImage.mockRejectedValue(new Error('provider fora'))
      const res = await POST(jsonRequest({ version: 3, engine: 'vega' }))
      expect(res.status).toBe(500)
      expect(mocks.refundNodes).toHaveBeenCalledWith(expect.anything(), 'user-1', planta3Nodes('vega'), { module: 'apresentar/planta3' })
      expect(insert).not.toHaveBeenCalled()
    })

    it('original sem traço (ink null) não dispara retry', async () => {
      process.env.PLANTA3_ENABLED = '1'
      mocks.computeInkScore.mockResolvedValue(null)
      const res = await POST(jsonRequest({ version: 3, engine: 'nb21' }))
      expect(res.status).toBe(200)
      expect(mocks.generateImage).toHaveBeenCalledTimes(1)
    })

    it('PLANTA3_MAX_ATTEMPTS não passa do que o preço cobre', async () => {
      process.env.PLANTA3_ENABLED = '1'
      process.env.PLANTA3_MAX_ATTEMPTS = '5'
      mocks.computeInkScore.mockResolvedValue(ink(0.1))
      await POST(jsonRequest({ version: 3, engine: 'nb21' }))
      expect(mocks.generateImage).toHaveBeenCalledTimes(2)
    })
  })
})
