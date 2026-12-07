// Bench da Planta Humanizada 3.0 — qual motor humaniza melhor uma planta.
//
// ⚠️ A fase generate GASTA DINHEIRO DE VERDADE (fal + Gemini). Nunca roda na
// suíte normal: só com BENCH_PLAN3=1 e BENCH_PLAN3_APPROVE_USD (teto em
// dólares). O custo da fase sai calculado ANTES da primeira chamada; passou do
// teto, nada sai. Retomável: o que já tem arquivo em data/ não se repete.
//
//   BENCH_PLAN3=1 BENCH_PLAN3_PHASE=plan     npx vitest run tests/bench-plan3 --reporter=verbose   (grátis: custo)
//   BENCH_PLAN3=1 BENCH_PLAN3_PHASE=check    …                                  (grátis: chaves e plantas)
//   BENCH_PLAN3=1 BENCH_PLAN3_PHASE=generate BENCH_PLAN3_APPROVE_USD=5 …        (PAGO: leitura + motores)
//   BENCH_PLAN3=1 BENCH_PLAN3_PHASE=sheet    …                                  (grátis: data/sheet.html, cega)
//   BENCH_PLAN3=1 BENCH_PLAN3_PHASE=report   …                                  (grátis: data/report.md)
//
// Opções: BENCH_PLAN3_ENGINES=antares,altair,rigel,sirius · BENCH_PLAN3_STYLES=realista
// · BENCH_PLAN3_REPEAT=1 · BENCH_PLAN3_LIMIT=n.
//
// As plantas entram em data/inputs/ (no .gitignore). Só plantas do dono ou com
// autorização: elas sobem para o fal e para o Gemini como no app.
// Todos os motores saem pelo fal (o mesmo transporte para todos); no app o
// Antares sai pela ModelArk, mais barata.

import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { PLAN3_ENGINES, PLAN3_READ_USD, PLAN3_SOURCE_MAX_SIDE, isPlan3EngineId, type Plan3EngineId } from '@/lib/plan3/config'
import { computeInkScore } from '@/lib/ai/fidelity/ink-score'
import { fitPlan3Output } from '@/lib/plan3/output'
import { buildPlan3Prompt } from '@/lib/plan3/prompt'
import { readPlan3 } from '@/lib/plan3/read'
import { isPlan3Style, type Plan3Reading, type Plan3Style } from '@/lib/plan3/vocab'
import { loadEnvLocal } from '../helpers/env-local'
import { generate, uploadInput } from '../bench3/image'
import type { GeneratorSpec } from '../bench3/config'
import { blindId, buildLabelsHtml, type LabelCase, type Labels } from '../bench3/labels-page'
import { SpendCap } from '../bench3/store'
import { PLAN3_REASONS, outKey, planBench, reportMarkdown, summarize, type OutMeta } from './summary'

loadEnvLocal()

const ON = process.env.BENCH_PLAN3 === '1'
const PHASE = (process.env.BENCH_PLAN3_PHASE ?? 'plan').trim()
const list = (env: string | undefined, dflt: string[]) => (env ? env.split(',').map(s => s.trim()).filter(Boolean) : dflt)
const ENGINES = list(process.env.BENCH_PLAN3_ENGINES, ['antares', 'altair', 'rigel', 'sirius'])
const STYLES = list(process.env.BENCH_PLAN3_STYLES, ['realista'])
const REPEAT = Math.max(1, Math.min(3, Number(process.env.BENCH_PLAN3_REPEAT) || 1))
const LIMIT = Number(process.env.BENCH_PLAN3_LIMIT) || undefined
const CONCURRENCY = 4

for (const e of ENGINES) if (!isPlan3EngineId(e)) throw new Error(`BENCH_PLAN3_ENGINES: motor desconhecido "${e}"`)
for (const s of STYLES) if (!isPlan3Style(s)) throw new Error(`BENCH_PLAN3_STYLES: estilo desconhecido "${s}"`)
const engines = ENGINES as Plan3EngineId[]
const styles = STYLES as Plan3Style[]

const DATA = join(process.cwd(), 'tests', 'bench-plan3', 'data')
const DIR = {
  inputs: join(DATA, 'inputs'),
  prepped: join(DATA, 'prepped'),
  reads: join(DATA, 'reads'),
  outputs: join(DATA, 'outputs'),
  blind: join(DATA, 'blind'),
}
const LEDGER = join(DATA, 'ledger.jsonl')
const LABELS = join(DATA, 'labels.json')

interface Case { name: string; file: string }
interface ReadFile { ok: boolean; error: string | null; ms: number; reading: Plan3Reading | null }

const safe = (s: string) => s.replace(/[^a-z0-9._-]+/gi, '-')
const readJson = <T,>(p: string): T | null => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) as T : null)
const writeJson = (p: string, v: unknown) => writeFileSync(p, JSON.stringify(v, null, 2))
const ledger = (e: Record<string, unknown>) => appendFileSync(LEDGER, JSON.stringify({ at: new Date().toISOString(), ...e }) + '\n')

function listCases(): Case[] {
  if (!existsSync(DIR.inputs)) return []
  const all = readdirSync(DIR.inputs)
    .filter(f => /\.(jpe?g|png|webp)$/i.test(f))
    .sort()
    .map(f => ({ name: safe(f.replace(/\.[^.]+$/, '')), file: join(DIR.inputs, f) }))
  return LIMIT ? all.slice(0, LIMIT) : all
}

const preppedPath = (c: Case) => join(DIR.prepped, `${c.name}.png`)
const readPath = (c: Case) => join(DIR.reads, `${c.name}.json`)
const outPng = (key: string) => join(DIR.outputs, `${key}.png`)
const outMetaPath = (key: string) => join(DIR.outputs, `${key}.json`)

/** Mesmo preparo da rota /api/plan3/read: gira pelo EXIF, fundo branco, ≤2560 px, PNG. */
async function prep(c: Case): Promise<{ png: Buffer; width: number; height: number }> {
  const p = preppedPath(c)
  if (!existsSync(p)) {
    const png = await sharp(readFileSync(c.file)).rotate().flatten({ background: '#ffffff' })
      .resize({ width: PLAN3_SOURCE_MAX_SIDE, height: PLAN3_SOURCE_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .png().toBuffer()
    writeFileSync(p, png)
  }
  const png = readFileSync(p)
  const meta = await sharp(png).metadata()
  return { png, width: meta.width!, height: meta.height! }
}

async function pool<T>(items: T[], fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  let failure: unknown = null
  const worker = async () => {
    while (next < items.length && !failure) {
      const item = items[next++]
      try { await fn(item) } catch (err) { failure = err }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker))
  if (failure) throw failure
}

function ensureDirs() { for (const d of Object.values(DIR)) mkdirSync(d, { recursive: true }) }

function phaseCost(cases: Case[]) {
  const unread = cases.filter(c => !existsSync(readPath(c))).length
  const pending = cases.length * engines.length * styles.length * REPEAT
  const done = cases.flatMap(c => engines.flatMap(e => styles.flatMap(s => Array.from({ length: REPEAT }, (_, i) => outKey(c.name, e, s, i + 1)))))
    .filter(k => existsSync(outMetaPath(k))).length
  // O plano conta tudo; o que já existe sai do teto abaixo (retomável).
  const plan = planBench({ cases: cases.length, unread, engines, styles, repeat: REPEAT })
  return { plan, pending, done }
}

describe.skipIf(!ON)('bench Planta Humanizada 3.0', () => {
  it(`fase ${PHASE}`, async () => {
    ensureDirs()
    const cases = listCases()

    if (PHASE === 'plan') {
      const { plan, pending, done } = phaseCost(cases)
      console.log(`plantas: ${cases.length} · motores: ${engines.join(', ')} · estilos: ${styles.join(', ')} · repetições: ${REPEAT}`)
      for (const l of plan.lines) console.log(`  ${l.id.padEnd(18)} ${String(l.calls).padStart(4)} × US$ ${l.unitUsd.toFixed(4)} = US$ ${l.usd.toFixed(2)}`)
      console.log(`total estimado: US$ ${plan.totalUsd.toFixed(2)} (${done}/${pending} imagens já feitas não se repetem)`)
      return
    }

    if (PHASE === 'check') {
      expect(process.env.FAL_KEY, 'falta FAL_KEY no .env.local').toBeTruthy()
      expect(process.env.GEMINI_API_KEY || process.env.GOOGLE_VERTEX_PROJECT, 'falta GEMINI_API_KEY (ou Vertex) no .env.local').toBeTruthy()
      expect(cases.length, `nenhuma planta em ${relative(process.cwd(), DIR.inputs)}`).toBeGreaterThan(0)
      for (const c of cases) {
        const { width, height } = await prep(c)
        console.log(`  ${c.name}: ${width}×${height}`)
      }
      return
    }

    if (PHASE === 'generate') {
      const { plan } = phaseCost(cases)
      const cap = Number(process.env.BENCH_PLAN3_APPROVE_USD)
      if (!Number.isFinite(cap) || cap <= 0) throw new Error(`fase paga sem BENCH_PLAN3_APPROVE_USD. Estimativa: US$ ${plan.totalUsd.toFixed(2)}`)
      const spend = new SpendCap(cap)

      // 1) leitura, uma por planta (a mesma para todos os motores)
      const urls = new Map<string, string>()
      for (const c of cases) {
        const { png } = await prep(c)
        urls.set(c.name, await uploadInput(c.name, png, 'image/png'))
        if (existsSync(readPath(c))) continue
        spend.reserve(PLAN3_READ_USD, `leitura ${c.name}`)
        const t0 = Date.now()
        let file: ReadFile
        try {
          file = { ok: true, error: null, ms: 0, reading: await readPlan3(urls.get(c.name)!) }
        } catch (err) {
          file = { ok: false, error: String((err as Error)?.message ?? err).slice(0, 300), ms: 0, reading: null }
        }
        file.ms = Date.now() - t0
        writeJson(readPath(c), file)
        ledger({ kind: 'read', case: c.name, usd: PLAN3_READ_USD, ms: file.ms, ok: file.ok })
        console.log(`  leitura ${c.name}: ${file.ok ? `${file.reading!.rooms.length} ambientes` : file.error}`)
      }

      // 2) motores — o prompt e os nomes seguem a regra do app
      const jobs = cases.flatMap(c => engines.flatMap(e => styles.flatMap(s => Array.from({ length: REPEAT }, (_, i) => ({ c, e, s, rep: i + 1 })))))
        .filter(j => !existsSync(outMetaPath(outKey(j.c.name, j.e, j.s, j.rep))))
      await pool(jobs, async ({ c, e, s, rep }) => {
        const key = outKey(c.name, e, s, rep)
        const engine = PLAN3_ENGINES[e]
        const src = await prep(c)
        const reading = readJson<ReadFile>(readPath(c))?.reading ?? null
        const labels = !!reading && !reading.hasPrintedLabels && reading.rooms.length > 0
        const prompt = buildPlan3Prompt({ style: s, reading, labels })
        spend.reserve(engine.estUsd, key)
        const spec = { id: e, falEndpoint: engine.falEndpoint, params: () => engine.params } as unknown as GeneratorSpec
        const res = await generate(spec, urls.get(c.name)!, prompt, { width: src.width, height: src.height }, 240_000)
        const meta: OutMeta = {
          key, case: c.name, engine: e, style: s, rep, labels,
          ok: res.ok, error: res.error, ms: res.ms, usd: engine.estUsd,
          width: null, height: null, aligned: null, aspectDelta: null, ink: null,
        }
        if (res.ok && res.png) {
          const fitted = await fitPlan3Output(res.png, src)
          writeFileSync(outPng(key), fitted.png)
          meta.width = fitted.width; meta.height = fitted.height
          meta.aligned = fitted.aligned; meta.aspectDelta = fitted.aspectDelta
          const ink = await computeInkScore(src.png, fitted.png).catch(() => null)
          meta.ink = ink ? { score: ink.score, lineRecall: ink.lineRecall, worstRegionRecall: ink.worstRegionRecall } : null
        }
        writeJson(outMetaPath(key), meta)
        ledger({ kind: 'generate', key, usd: engine.estUsd, ms: res.ms, ok: res.ok, error: res.error })
        console.log(`  ${key}: ${res.ok ? `traço ${Math.round((meta.ink?.lineRecall ?? 0) * 100)}% · ${(res.ms / 1000).toFixed(0)} s` : res.error}`)
      })
      console.log(`gasto estimado nesta execução: US$ ${spend.total.toFixed(2)} (teto US$ ${cap.toFixed(2)})`)
      return
    }

    if (PHASE === 'sheet') {
      // Página cega: a imagem ganha o id cego, e nem o arquivo nem o DOM dizem o motor.
      const page: LabelCase[] = []
      for (const c of cases) {
        if (!existsSync(preppedPath(c))) continue
        const renders = readdirSync(DIR.outputs)
          .filter(f => f.startsWith(`${c.name}--`) && f.endsWith('.json'))
          .map(f => readJson<OutMeta>(join(DIR.outputs, f))!)
          .filter(m => m.ok && existsSync(outPng(m.key)))
          .map(m => {
            const id = blindId(m.key)
            copyFileSync(outPng(m.key), join(DIR.blind, `${id}.png`))
            return { key: m.key, caseName: c.name, png: `blind/${id}.png` }
          })
        if (renders.length) page.push({ name: c.name, input: relative(DATA, preppedPath(c)).replace(/\\/g, '/'), renders, reads: [] })
      }
      writeFileSync(join(DATA, 'sheet.html'), buildLabelsHtml(page, {
        exportName: 'labels.json',
        title: 'Bench Planta Humanizada 3.0',
        question: 'Entregaria esta planta humanizada ao cliente do arquiteto?',
        reasons: PLAN3_REASONS,
        note: 'Os nomes dos ambientes entram por cima no app; aqui conta o traço, o mobiliário e não ter texto inventado. Exporte para tests/bench-plan3/data/labels.json.',
      }))
      console.log(`data/sheet.html: ${page.length} plantas, ${page.reduce((s, p) => s + p.renders.length, 0)} imagens`)
      return
    }

    if (PHASE === 'report') {
      const metas = existsSync(DIR.outputs)
        ? readdirSync(DIR.outputs).filter(f => f.endsWith('.json')).map(f => readJson<OutMeta>(join(DIR.outputs, f))!)
        : []
      const labels = readJson<Labels>(LABELS)
      const md = reportMarkdown(summarize(metas, labels), { cases: new Set(metas.map(m => m.case)).size, labeled: !!labels })
      writeFileSync(join(DATA, 'report.md'), md)
      console.log(md)
      return
    }

    throw new Error(`BENCH_PLAN3_PHASE desconhecida: ${PHASE}`)
  }, 3_600_000)
})

describe.skipIf(ON)('bench Planta Humanizada 3.0 (desligado)', () => {
  it('só roda com BENCH_PLAN3=1', () => { expect(ON).toBe(false) })
})
