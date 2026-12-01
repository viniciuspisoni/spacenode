import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
const ctx = vi.hoisted(() => ({ access: vi.fn(), edit: vi.fn(), vision: vi.fn() }))
vi.mock('@/lib/nodi/revisions/access', () => ({
  revisionAccess: ctx.access,
  RevisionError: class extends Error { constructor(public status: number, msg: string) { super(msg) } },
}))
vi.mock('@/app/api/edit-v4/route', () => ({ POST: ctx.edit }))
vi.mock('@/lib/gemini', () => ({ geminiTextJson: vi.fn(), geminiMultiVisionJson: ctx.vision }))
vi.mock('@/lib/nodi/revisions/usage', () => ({ recordRevisionUsage: vi.fn(), withRevisionUsage: (_: unknown, fn: () => Promise<unknown>) => fn() }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => ({ allowed: true }) }))
vi.mock('@/lib/storage/fetch', () => ({ fetchStorageBuffer: async () => Buffer.from('input') }))
vi.mock('sharp', () => ({ default: () => ({ metadata: async () => ({ width: 100, height: 100 }), png: () => ({ toBuffer: async () => Buffer.from('mask') }) }) }))
vi.mock('@/lib/spaces/edit-route-helpers', () => ({ uploadEditAsset: async () => 'https://assets.invalid/mask.png' }))
import { POST } from '@/app/api/nodi/revisoes/route'
type Row = Record<string, unknown>
// Evaluate the same predicates and atomic update projections used by the route.
function database(rows: Row[]) {
  return {
    from: () => {
      const conditions: ((row: Row) => boolean)[] = []
      let patch: Row | null = null
      function commit() {
        const row = rows.find(r => conditions.every(p => p(r)))
        if (row && patch) Object.assign(row, patch)
        return { data: row ? { ...row } : null, error: null }
      }
      const q = {
        select: () => q, update: (p: Row) => { patch = p; return q },
        eq: (k: string, v: unknown) => { conditions.push(r => r[k] === v); return q },
        in: (k: string, values: unknown[]) => { conditions.push(r => values.includes(r[k])); return q },
        maybeSingle: async () => commit(), then: (resolve: (x: ReturnType<typeof commit>) => unknown) => resolve(commit())
      }
      return q
    }
  }
}
const owner = randomUUID(), workspace = randomUUID(), id = randomUUID()
let root: Row
let rows: Row[]
function post(body: Row) {
  return POST(new NextRequest('https://fixture.invalid/api/nodi/revisoes', { method: 'POST', body: JSON.stringify(body) }))
}
const run = (view = id, version = 0, price = 18) => post({ action: 'run', id: view, version, price })
beforeEach(() => {
  vi.clearAllMocks()
  root = {
    id, creator: owner, workspace_id: workspace, status: 'draft', version: 0, shared: true, proof_id: null, source_url: 'base',
    change_text: 'Portas inferiores em freijó', preserve_text: 'Bancada e piso', points: [[.1, .1], [.8, .1], [.8, .6]]
  }
  rows = [root]
  ctx.access.mockResolvedValue({ db: database(rows), userId: owner, workspace: { workspaceId: workspace }, studio: true, price: 18, balance: { totalBalance: 100 } })
  ctx.edit.mockResolvedValue(Response.json({ result_url: 'result', job_id: randomUUID(), charge: { debited: true }, nodes_cost: 18 }))
  ctx.vision.mockResolvedValue('{"report":"Portas alteradas. Divergência na bancada."}')
})
describe('API de revisões', () => {
  it('executa o editor uma vez em dois cliques e exige decisão humana para aprovar', async () => {
    const responses = await Promise.all([run(), run()])
    expect(responses.some(r => r.ok)).toBe(true)
    expect(ctx.edit).toHaveBeenCalledTimes(1)
    const payload = await ctx.edit.mock.calls[0][0].json()
    expect(payload).toMatchObject({ action: 'swap_material', mask_url: 'https://assets.invalid/mask.png', client_request_id: root.attempt_id })
    expect(ctx.vision.mock.calls[0][0].user).toContain('Bancada e piso')
    expect(root).toMatchObject({ nodes: 18, status: 'review', report: 'Portas alteradas. Divergência na bancada.' })
    expect((await post({ action: 'approve', id, version: 0 })).status).toBe(409)
    expect((await post({ action: 'approve', id, version: 1 })).ok).toBe(true)
    expect(root.status).toBe('approved')
  })
  it('nega fonte de outro escritório e orçamento vencido antes de chamar o motor', async () => {
    root.workspace_id = randomUUID()
    expect((await run()).status).toBe(404)
    root.workspace_id = workspace
    expect((await run(id, 0, 17)).status).toBe(409)
    expect(ctx.edit).not.toHaveBeenCalled()
  })
  it('isola falha de uma vista e retoma só a pendente', async () => {
    const child = { ...root, id: randomUUID(), proof_id: id }
    rows.push(child)
    expect((await run(child.id)).status).toBe(409)
    root.status = 'approved'
    ctx.edit.mockResolvedValueOnce(Response.json({ rejected: true, message: 'Refaça a seleção' }))
    await run(child.id)
    expect(child).toMatchObject({ status: 'failed', nodes: 0 })
    await run(child.id, 1)
    expect(child).toMatchObject({ status: 'review', nodes: 18, version: 2 })
    expect(root.status).toBe('approved')
    expect(ctx.edit).toHaveBeenCalledTimes(2)
  })
})
