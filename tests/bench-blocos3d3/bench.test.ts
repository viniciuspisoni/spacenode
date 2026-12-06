// Bench do Blocos 3D 3.0 — escolhe o motor de produção com objetos de
// arquitetura. Ver docs/SPACENODE-3.0-BLOCOS-3D.md.
//
// ⚠️ A fase run GASTA DINHEIRO DE VERDADE (fal + leitura no Gemini). Nunca roda
// na suíte normal: só com BLOCOS3D3_BENCH=1, e a fase paga exige
// BLOCOS3D3_BENCH_APPROVE_USD (teto em dólares). O custo estimado é somado
// ANTES da primeira chamada e a fase recusa se passar do teto.
//
//   BLOCOS3D3_BENCH=1 BLOCOS3D3_BENCH_DIR=<pasta> BLOCOS3D3_BENCH_PHASE=plan  npx vitest run tests/bench-blocos3d3
//   … BLOCOS3D3_BENCH_PHASE=run BLOCOS3D3_BENCH_APPROVE_USD=12                (pago)
//   … BLOCOS3D3_BENCH_PHASE=page                                                (grátis: página cega)
//
// <pasta>/objetos.json: [{ id, rotulo, vistas: [frente, esquerda, trás, direita],
// multivista?: boolean, creditos: [string] }], com os caminhos das fotos
// relativos à pasta. Saídas em <pasta>/out. Retomável: o que já tem arquivo
// não é chamado de novo (nem pago de novo).

import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadEnvLocal } from '../helpers/env-local'

const ON = process.env.BLOCOS3D3_BENCH === '1'
const PHASE = process.env.BLOCOS3D3_BENCH_PHASE ?? 'plan'
const DIR = process.env.BLOCOS3D3_BENCH_DIR ?? ''
const APPROVE = Number(process.env.BLOCOS3D3_BENCH_APPROVE_USD ?? '0')
const SINGLE_ENGINES = ['tripo-h35', 'rodin-25', 'meshy-t25', 'trellis-2'] as const
const READ_USD = 0.001
const POLL_MS = 8_000
const TIMEOUT_MS = 25 * 60_000

interface BenchObject { id: string; rotulo: string; vistas: string[]; multivista?: boolean; creditos: string[] }
interface BenchRun { object: BenchObject; key: string; engine: (typeof SINGLE_ENGINES)[number]; photos: string[] }

const OUT = () => join(DIR, 'out')
const readJson = <T,>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T
const writeJson = (p: string, v: unknown) => writeFileSync(p, JSON.stringify(v, null, 2))

function loadObjects(): BenchObject[] {
  return readJson<BenchObject[]>(join(DIR, 'objetos.json'))
}

function planRuns(objects: BenchObject[]): BenchRun[] {
  const runs: BenchRun[] = []
  for (const o of objects) {
    for (const e of SINGLE_ENGINES) runs.push({ object: o, key: e, engine: e, photos: [o.vistas[0]] })
    if (o.multivista && o.vistas.length > 1) runs.push({ object: o, key: 'tripo-h35-mv', engine: 'tripo-h35', photos: o.vistas })
  }
  return runs
}

async function estUsd(runs: BenchRun[], objects: BenchObject[]): Promise<number> {
  const { BLOCOS3D3_ENGINES } = await import('@/lib/blocos3d3/config')
  return runs.reduce((s, r) => s + BLOCOS3D3_ENGINES[r.engine].estUsd, 0) + objects.length * READ_USD
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

describe.skipIf(!ON)('bench Blocos 3D 3.0', () => {
  it(`fase ${PHASE}`, async () => {
    expect(DIR, 'BLOCOS3D3_BENCH_DIR').not.toBe('')
    loadEnvLocal()
    const objects = loadObjects()
    const runs = planRuns(objects)
    const usd = await estUsd(runs, objects)
    mkdirSync(OUT(), { recursive: true })

    if (PHASE === 'plan') {
      for (const r of runs) console.log(`${r.object.id.padEnd(12)} ${r.key.padEnd(14)} ${r.photos.length} foto(s)`)
      console.log(`${runs.length} gerações + ${objects.length} leituras ≈ US$ ${usd.toFixed(2)}`)
      return
    }

    if (PHASE === 'run') {
      const pending = runs.filter(r => !existsSync(join(OUT(), r.object.id, r.key, 'lite.glb')))
      const pendingUsd = await estUsd(pending, objects.filter(o => !existsSync(join(OUT(), o.id, 'leitura.json'))))
      console.log(`faltam ${pending.length} gerações ≈ US$ ${pendingUsd.toFixed(2)} (teto ${APPROVE})`)
      expect(pendingUsd, 'custo acima do teto aprovado').toBeLessThanOrEqual(APPROVE)
      if (!pending.length) return

      const { fal } = await import('@fal-ai/client')
      fal.config({ credentials: process.env.FAL_KEY })
      const { submitBlock, pollBlock, endpointFor } = await import('@/lib/blocos3d3/engines')
      const { readBlockPhoto } = await import('@/lib/blocos3d3/reading')
      const { processBlock } = await import('@/lib/blocos3d3/process')
      const { BLOCOS3D3_ENGINES } = await import('@/lib/blocos3d3/config')
      const { cmToM } = await import('@/lib/blocos3d3/shared')

      // 1. Fotos no storage do fal (uma vez por arquivo).
      const upPath = join(OUT(), 'uploads.json')
      const uploads: Record<string, string> = existsSync(upPath) ? readJson(upPath) : {}
      for (const p of new Set(pending.flatMap(r => r.photos))) {
        if (uploads[p]) continue
        const bytes = readFileSync(join(DIR, p))
        const type = extname(p).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg'
        uploads[p] = await fal.storage.upload(new Blob([bytes], { type }))
        writeJson(upPath, uploads)
      }

      // 2. Leitura da foto da frente (como a tela faz antes de cobrar).
      const readings: Record<string, Awaited<ReturnType<typeof readBlockPhoto>>> = {}
      for (const o of objects) {
        const dir = join(OUT(), o.id)
        mkdirSync(dir, { recursive: true })
        const p = join(dir, 'leitura.json')
        if (!existsSync(p)) writeJson(p, await readBlockPhoto(uploads[o.vistas[0]] ?? (await fal.storage.upload(new Blob([readFileSync(join(DIR, o.vistas[0]))], { type: 'image/jpeg' })))))
        readings[o.id] = readJson(p)
        copyFileSync(join(DIR, o.vistas[0]), join(dir, 'foto' + extname(o.vistas[0])))
      }

      // 3. Gerações em paralelo; cada uma retoma pelo request_id gravado.
      await Promise.all(pending.map(async r => {
        const dir = join(OUT(), r.object.id, r.key)
        mkdirSync(dir, { recursive: true })
        const reqPath = join(dir, 'pedido.json')
        let req: { requestId: string; endpoint: string; submittedAt: number }
        if (existsSync(reqPath)) req = readJson(reqPath)
        else {
          // Medidas: o usuário típico não digita; o processamento usa a do
          // motor (Tripo) ou a estimativa da leitura em escala única.
          const s = await submitBlock(r.engine, r.photos.map(p => uploads[p]), null)
          req = { ...s, submittedAt: Date.now() }
          writeJson(reqPath, req)
        }
        let startedAt: number | null = null
        for (;;) {
          if (Date.now() - req.submittedAt > TIMEOUT_MS) { writeJson(join(dir, 'falha.json'), { erro: 'tempo limite' }); return }
          let st
          try { st = await pollBlock(req.endpoint, req.requestId) } catch { await sleep(POLL_MS); continue }
          if (st.status === 'processing') {
            if (st.queuePosition === null && startedAt === null) startedAt = Date.now()
            await sleep(POLL_MS); continue
          }
          if (st.status === 'failed') { writeJson(join(dir, 'falha.json'), { erro: st.message }); console.log(`✗ ${r.object.id}/${r.key}: ${st.message}`); return }
          const raw = new Uint8Array(await (await fetch(st.glbUrl)).arrayBuffer())
          writeFileSync(join(dir, 'raw.glb'), raw)
          const spec = BLOCOS3D3_ENGINES[r.engine]
          const out = await processBlock({
            glb: raw,
            name: readings[r.object.id].info.name,
            userDims: null,
            engineMetric: spec.metric,
            frontYawDeg: spec.frontYawDeg,
            estimatedDims: cmToM(readings[r.object.id].info.estimateCm),
          })
          writeFileSync(join(dir, 'lite.glb'), out.lite)
          writeFileSync(join(dir, 'detail.glb'), out.detail)
          writeJson(join(dir, 'stats.json'), {
            engine: r.engine, endpoint: endpointFor(r.engine, r.photos.length), fotos: r.photos.length,
            usd: spec.estUsd, totalMs: Date.now() - req.submittedAt,
            genMs: startedAt ? Date.now() - startedAt : null,
            dims: out.dims, ...out.stats,
          })
          console.log(`✓ ${r.object.id}/${r.key} ${Math.round((Date.now() - req.submittedAt) / 1000)} s`)
          return
        }
      }))
      return
    }

    if (PHASE === 'page') {
      const { buildBlindPage } = await import('./page')
      const res = await buildBlindPage(OUT(), DIR, objects, runs.map(r => ({ object: r.object.id, key: r.key })))
      console.log(res)
      return
    }

    throw new Error(`fase desconhecida: ${PHASE}`)
  }, 40 * 60_000)
})
