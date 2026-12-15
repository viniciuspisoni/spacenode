// tests/bakeoff/harness.test.ts
//
// Harness do bake-off de motores (scripts/bakeoff), de ponta a ponta e SEM
// fornecedor: a camada de imagem e a auditoria de visão são dublês. Cobre as
// regras de segurança da spec (banco só leitura, teto de custo, nada de
// upload nem de débito) e o caminho run → score → report.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { renderScenePng, FAITHFUL_VARIANT } from '../fidelity/fixtures'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bakeoff-test-'))
process.env.BAKEOFF_OUTPUT_DIR = tmp

const calls: { endpoint: string; images: number; labels: (string | null)[]; seed: unknown; deliver: string; model: string | undefined }[] = []
let faithful: Buffer

vi.mock('@/lib/ai/image-provider', () => ({
  generateImage: vi.fn(async (args: {
    falEndpoint: string; falInput: { image_urls: string[] }; imageLabels?: (string | null)[]
    gcpConfig?: { seed?: number }; deliver: { kind: string }
    observe?: (m: unknown, call: () => Promise<unknown>, measure?: (v: unknown) => { usd: number }) => Promise<unknown>
  }) => {
    const gemini = args.falEndpoint.includes('nano-banana')
    calls.push({
      endpoint: args.falEndpoint, images: args.falInput.image_urls.length, labels: args.imageLabels ?? [],
      seed: args.gcpConfig?.seed, deliver: args.deliver.kind, model: process.env.GCP_IMAGE_MODEL_NANO_BANANA_21,
    })
    // Gemini devolve o canvas com as margens; os outros, o formato do print.
    const first = args.falInput.image_urls[0]
    let out = faithful
    if (gemini && first.startsWith('data:')) {
      const framed = Buffer.from(first.slice(first.indexOf(',') + 1), 'base64')
      const meta = await sharp(framed).metadata()
      const inner = await sharp(faithful).metadata()
      out = await sharp(framed).composite([{
        input: faithful,
        left: Math.floor((meta.width! - inner.width!) / 2), top: Math.floor((meta.height! - inner.height!) / 2),
      }]).png().toBuffer()
    }
    await args.observe?.({}, async () => ({}), () => ({ usd: 0.1234 }))
    const override = process.env.GCP_IMAGE_MODEL_NANO_BANANA_21
    return {
      images: [{ url: `data:image/png;base64,${out.toString('base64')}`, width: null, height: null }],
      provider: gemini ? 'gcp' : args.falEndpoint.includes('seedream') ? 'ark' : 'fal',
      providerModel: args.falEndpoint === 'google/nano-banana-2.1/edit' ? (override ?? 'gemini-nano-banana-2.1') : 'modelo-de-teste',
      requestId: 'req-test', fallbackUsed: false, latencyMs: 10, errorMessage: null,
    }
  }),
}))

vi.mock('@/lib/spaces/preserve-validate', () => ({
  checkArchitecturalPreservation: vi.fn(async () => ({
    preserved: true, warning: false, score: 0.9, material_changed: false,
    attributes: { volumetria: 1, aberturas: 1, telhado: 1, implantacao: 1, proporcoes: 1, camera: 1, materiais: 0.8 },
  })),
}))

async function writeCase(id: string, block: string, refs: number) {
  const { caseDir } = await import('@/scripts/bakeoff/lib/cases')
  const dir = caseDir(id)
  fs.mkdirSync(dir, { recursive: true })
  const input = path.join(dir, 'input.png')
  fs.writeFileSync(input, await renderScenePng())
  const fields = ['piso', 'paredes', 'bancadas', 'marcenaria']
  const images = [{ role: 'input', url: 'https://v3b.fal.media/files/test/input.png', file: input, mime: 'image/png' }]
  for (let i = 0; i < refs; i++) {
    const file = path.join(dir, `ref-${i + 1}.png`)
    fs.writeFileSync(file, await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 120 + i * 20, g: 90, b: 60 } } }).png().toBuffer())
    images.push({ role: 'material', url: `https://v3b.fal.media/files/test/ref-${i + 1}.png`, field: fields[i], file, mime: 'image/png' } as never)
  }
  const snapshot = {
    id, table: 'renders', block, kind: 'render', label: 'teste', projectType: 'interior', images,
    config: { projectType: 'interior', lighting: 'Nublado', background: 'Preservar Original', sceneElements: [], geometryLock: 85 },
    userPrompt: null, storedPrompt: 'prompt gravado', preservationLevel: null, deviations: [],
    original: { engine: 'vega', createdAt: null, outputUrl: null, geometryScore: null, semanticScore: null, materials: null },
  }
  fs.writeFileSync(path.join(dir, 'case.json'), JSON.stringify(snapshot))
  return snapshot as never
}

beforeAll(async () => { faithful = await renderScenePng(FAITHFUL_VARIANT) })
afterAll(() => { fs.rmSync(tmp, { recursive: true, force: true }) })

describe('bake-off: regras de segurança', () => {
  it('o cliente do banco recusa escrita e rpc antes de sair para a rede', async () => {
    const { readOnlyFetch, ReadOnlyViolationError } = await import('@/scripts/bakeoff/lib/db')
    const base = 'https://example.supabase.co/rest/v1'
    await expect(readOnlyFetch(`${base}/renders`, { method: 'POST', body: '{}' })).rejects.toBeInstanceOf(ReadOnlyViolationError)
    await expect(readOnlyFetch(`${base}/renders?id=eq.1`, { method: 'PATCH' })).rejects.toBeInstanceOf(ReadOnlyViolationError)
    await expect(readOnlyFetch(`${base}/vistas?id=eq.1`, { method: 'DELETE' })).rejects.toBeInstanceOf(ReadOnlyViolationError)
    await expect(readOnlyFetch(`${base}/rpc/consume_workspace_nodes`, { method: 'POST' })).rejects.toBeInstanceOf(ReadOnlyViolationError)
    await expect(readOnlyFetch(`${base}/rpc/qualquer`)).rejects.toBeInstanceOf(ReadOnlyViolationError)
  })

  it('o código do harness não tem caminho de escrita em produção', () => {
    const root = path.resolve(process.cwd(), 'scripts/bakeoff')
    const files = fs.readdirSync(root, { recursive: true }).map(String).filter(f => f.endsWith('.ts'))
    expect(files.length).toBeGreaterThan(8)
    for (const file of files) {
      // Sem comentários e sem o hash do relatório (crypto: createHash().update()).
      const code = fs.readFileSync(path.join(root, file), 'utf8').replace(/\/\/.*$/gm, '').replace(/createHash\('sha1'\)\.update\(/g, '')
      expect(code, file).not.toMatch(/\.(insert|update|upsert|delete|rpc)\(/)
      expect(code, file).not.toMatch(/uploadToStorage|fal\.storage|observeApiCall|createAdminClient|refundNodes|consume_workspace_nodes/)
      expect(code, file).not.toMatch(/['"`]\/api\//)
    }
  })

  it('o teto de custo nunca passa de US$ 80 e a reserva barra a chamada', async () => {
    const { Budget, BudgetExceededError, HARD_CAP_USD } = await import('@/scripts/bakeoff/lib/budget')
    expect(new Budget(500).cap).toBe(HARD_CAP_USD)
    const budget = new Budget(0.2)
    const release = budget.reserve(0.15)
    expect(() => budget.reserve(0.15)).toThrow(BudgetExceededError)
    release()
    budget.record({ run: 't', kind: 'generation', engine: 'vega', caseId: 'x', usd: 0.15, source: 'estimate' })
    expect(() => budget.reserve(0.15)).toThrow(BudgetExceededError)
    // O livro persiste: uma nova execução enxerga o que já foi gasto.
    expect(new Budget(0.2).spent).toBeCloseTo(0.15, 5)
    fs.rmSync(path.join(tmp, 'ledger.json'))
  })
})

describe('bake-off: catálogo', () => {
  it('são os sete motores da spec, com as rotas certas', async () => {
    const { ENGINES, ENGINE_ORDER, SEEDS } = await import('@/scripts/bakeoff/engines')
    expect(ENGINE_ORDER).toHaveLength(7)
    expect(ENGINE_ORDER.filter(e => ENGINES[e].role === 'baseline')).toEqual(['vega', 'quasar'])
    expect(ENGINES.vega.model).toBe('gemini-3-pro-image')
    expect(ENGINES.quasar.model).toBe('dola-seedream-5-0-pro-260628')
    expect(ENGINES.nb3).toMatchObject({ model: 'gemini-nano-banana-3', route: 'vertex' })
    expect(ENGINES.nb21).toMatchObject({ model: 'gemini-nano-banana-2.1', route: 'vertex' })
    expect(ENGINES.seedream55).toMatchObject({ model: 'dola-seedream-5-5-261028', route: 'ark' })
    expect(ENGINES.mai27.route).toBe('fal')
    expect(ENGINES.gpt26).toMatchObject({ model: 'gpt-image-2.6-sunburst', route: 'openai' })
    expect(SEEDS).toHaveLength(2)
    // 28 × 7 × 2 no teto de reserva cabe nos US$ 80 com as auditorias.
    const perCase = ENGINE_ORDER.reduce((sum, e) => sum + ENGINES[e].estUsd, 0)
    expect(28 * 2 * perCase + 392 * 0.01).toBeLessThan(80)
  })

  it('cases.json tem os 28 casos da spec', async () => {
    const { loadCasesFile } = await import('@/scripts/bakeoff/lib/cases')
    const file = loadCasesFile()
    expect(file.cases).toHaveLength(28)
    expect(new Set(file.cases.map(c => c.id)).size).toBe(28)
    const count = (b: string) => file.cases.filter(c => c.block === b).length
    expect(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map(count)).toEqual([2, 6, 6, 4, 4, 4, 2])
    expect(file.cases.filter(c => c.table === 'vistas').every(c => c.block === 'F')).toBe(true)
    expect(file.smoke.cases).toHaveLength(2)
    expect(file.smoke.engines).toHaveLength(2)
  })
})

describe('bake-off: pedido ao motor', () => {
  it('espelha a 1ª tentativa de produção: canvas, rótulos, mapa de bordas e perfil', async () => {
    const { buildRequest } = await import('@/scripts/bakeoff/lib/generate')
    const { ENGINES } = await import('@/scripts/bakeoff/engines')
    const c = await writeCase('case-request', 'B', 2)

    const vega = await buildRequest(c, ENGINES.vega)
    expect(vega.frame).not.toBeNull()
    expect(vega.images).toHaveLength(4)                     // print + 2 amostras + mapa de bordas
    expect(vega.images[0].label).toContain('gray outer margins')
    expect(vega.images[1].label).toContain('MATERIAL SAMPLE')
    expect(vega.images[3].label).toContain('STRUCTURAL CONSTRAINT MAP')
    expect(vega.images.every(i => i.url.startsWith('data:'))).toBe(true)
    expect(vega.prompt).toContain('CANVAS CONTRACT')
    expect(vega.params).toMatchObject({ resolution: '2K', aspect_ratio: vega.frame!.aspectRatio })

    const quasar = await buildRequest(c, ENGINES.quasar)
    expect(quasar.frame).toBeNull()
    expect(quasar.images[0].url).toBe('https://v3b.fal.media/files/test/input.png')
    expect(quasar.prompt).not.toContain('CANVAS CONTRACT')
    expect(quasar.prompt).not.toBe(vega.prompt)             // perfil seedream-pro ≠ gemini-pro
  })

  it('motor com limite de imagens perde amostra, não o mapa de bordas', async () => {
    const { buildRequest } = await import('@/scripts/bakeoff/lib/generate')
    const { ENGINES } = await import('@/scripts/bakeoff/engines')
    const c = await writeCase('case-limit', 'B', 4)
    const mai = await buildRequest(c, ENGINES.mai27)
    expect(mai.images).toHaveLength(5)
    expect(mai.edgeMapUsed).toBe(true)
    expect(mai.deviations.some(d => d.includes('aceita 5 imagens'))).toBe(true)
    const gpt = await buildRequest(c, ENGINES.gpt26)
    expect(gpt.images).toHaveLength(6)
  })
})

describe('bake-off: run → score → report', () => {
  it('dois casos em dois motores, de ponta a ponta', async () => {
    const { generateOnce } = await import('@/scripts/bakeoff/lib/generate')
    const { ENGINES, SEEDS } = await import('@/scripts/bakeoff/engines')
    const { Budget } = await import('@/scripts/bakeoff/lib/budget')
    const { runDir } = await import('@/scripts/bakeoff/lib/env')
    const { scoreRun } = await import('@/scripts/bakeoff/score')
    const { buildReport } = await import('@/scripts/bakeoff/report')
    const budget = new Budget()
    const cases = [await writeCase('case-one', 'A', 0), await writeCase('case-two', 'B', 2)]
    calls.length = 0

    for (const c of cases) for (const engine of ['vega', 'quasar'] as const) {
      const dir = path.join(runDir('teste'), 'gen', (c as { id: string }).id, engine, `s${SEEDS[0]}`)
      const r = await generateOnce({ run: 'teste', dir, c, engine: ENGINES[engine], seed: SEEDS[0], budget })
      expect(r.ok, r.error ?? '').toBe(true)
      expect(r.usd).toBeCloseTo(0.1234, 4)
      expect(r.usdSource).toBe('provider')
      expect(r.productionWouldReject).toBe(false)
      expect(r.prompt.version).toBe('render-model-fidelity-v1')
      expect(fs.existsSync(path.join(dir, 'out.png'))).toBe(true)
      // Margens temporárias recortadas: a saída volta ao formato do print.
      const meta = await sharp(path.join(dir, 'out.png')).metadata()
      expect(Math.abs(meta.width! / meta.height! - r.source!.width / r.source!.height)).toBeLessThan(0.02)
    }
    expect(calls).toHaveLength(4)
    expect(calls.every(call => call.deliver === 'dataUrl')).toBe(true)          // nunca sobe para o Storage
    expect(calls.filter(call => call.endpoint.includes('nano-banana')).every(call => call.seed === SEEDS[0])).toBe(true)

    const scored = await scoreRun('teste', { audit: true, force: false, budget })
    expect(scored).toMatchObject({ scored: 4, audits: 4, unavailable: 0 })
    // 4 gerações medidas + 4 auditorias estimadas no livro.
    expect(budget.spent).toBeCloseTo(4 * 0.1234 + 4 * 0.01, 4)
    // Segunda passada não paga de novo.
    expect((await scoreRun('teste', { audit: true, force: false, budget })).scored).toBe(0)

    const report = await buildReport('teste')
    expect(report.pairs).toBe(2)                                              // cada caso: Vega × Quasar
    const html = fs.readFileSync(report.html, 'utf8')
    // Nada na página entrega o motor nem o caso ("navegador" contém "vega": palavra inteira).
    for (const leak of ['vega', 'quasar', 'seedream', 'gemini', 'banana', 'case-one', 'case-two']) expect(html, leak).not.toMatch(new RegExp(`\\b${leak}\\b`, 'i'))
    const summary = fs.readFileSync(report.summary, 'utf8')
    expect(summary).toContain('vega;gemini-3-pro-image;baseline;2;2;0,0%')
    expect(summary).toContain('quasar;dola-seedream-5-0-pro-260628;baseline;2;2;0,0%')
    const key = JSON.parse(fs.readFileSync(path.join(runDir('teste'), 'pairs-key.json'), 'utf8')) as Record<string, { A: { engine: string }; B: { engine: string } }>
    for (const pair of Object.values(key)) expect([pair.A.engine, pair.B.engine].sort()).toEqual(['quasar', 'vega'])
    const votes = fs.readFileSync(path.join(runDir('teste'), 'votes.csv'), 'utf8').trim().split(/\r\n/)
    expect(votes).toHaveLength(3)
    expect(fs.readdirSync(path.join(runDir('teste'), 'pairs')).every(f => !/vega|quasar/.test(f))).toBe(true)
  })

  it('sem orçamento a geração não sai', async () => {
    const { generateOnce } = await import('@/scripts/bakeoff/lib/generate')
    const { ENGINES, SEEDS } = await import('@/scripts/bakeoff/engines')
    const { Budget, BudgetExceededError } = await import('@/scripts/bakeoff/lib/budget')
    const c = await writeCase('case-budget', 'E', 0)
    calls.length = 0
    const budget = new Budget(budgetSpentPlus(0.05))
    await expect(generateOnce({ run: 'teste', dir: path.join(tmp, 'budget'), c, engine: ENGINES.vega, seed: SEEDS[0], budget })).rejects.toBeInstanceOf(BudgetExceededError)
    expect(calls).toHaveLength(0)
  })

  it('o adaptador do Nano Banana 3 troca só o modelo e desfaz a troca', async () => {
    const { generateOnce } = await import('@/scripts/bakeoff/lib/generate')
    const { ENGINES, SEEDS } = await import('@/scripts/bakeoff/engines')
    const { Budget } = await import('@/scripts/bakeoff/lib/budget')
    const c = await writeCase('case-nb3', 'E', 0)
    calls.length = 0
    delete process.env.GCP_IMAGE_MODEL_NANO_BANANA_21
    const r = await generateOnce({ run: 'teste', dir: path.join(tmp, 'nb3'), c, engine: ENGINES.nb3, seed: SEEDS[1], budget: new Budget() })
    expect(r.ok, r.error ?? '').toBe(true)
    expect(calls[0]).toMatchObject({ endpoint: 'google/nano-banana-2.1/edit', model: 'gemini-nano-banana-3' })
    expect(r.providerModel).toBe('gemini-nano-banana-3')
    expect(process.env.GCP_IMAGE_MODEL_NANO_BANANA_21).toBeUndefined()
  })
})

function budgetSpentPlus(extra: number): number {
  const ledger = JSON.parse(fs.readFileSync(path.join(tmp, 'ledger.json'), 'utf8')) as { entries: { usd: number }[] }
  return ledger.entries.reduce((sum, e) => sum + e.usd, 0) + extra
}
