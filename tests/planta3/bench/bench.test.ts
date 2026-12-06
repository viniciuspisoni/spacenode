// Runner do teste cego da Planta Humanizada 3.0 — ver docs/PLANTA-HUMANIZADA-3.0.md.
//
// ⚠️ A fase `generate` GASTA DINHEIRO DE VERDADE (fal / Vertex / ModelArk) e
// debita nodes da conta de equipe usada no teste. Nunca roda na suíte normal:
// só com PLANTA3_BENCH=1, e a fase paga exige PLANTA3_BENCH_APPROVE_USD (teto
// em dólares). O runner calcula a estimativa ANTES da primeira chamada e
// recusa se passar do teto; durante a execução cada chamada reserva o pior
// caso e nada sai depois do teto.
//
//   PLANTA3_BENCH=1 PLANTA3_BENCH_PHASE=plan     npx vitest run tests/planta3/bench --reporter=verbose   (grátis)
//   PLANTA3_BENCH=1 PLANTA3_BENCH_PHASE=check    …   (grátis: envs, plantas, equipe, saldo)
//   PLANTA3_BENCH=1 PLANTA3_BENCH_PHASE=generate PLANTA3_BENCH_APPROVE_USD=8 …   (PAGO)
//   PLANTA3_BENCH=1 PLANTA3_BENCH_PHASE=labels   …   (grátis: data/labels.html)
//   PLANTA3_BENCH=1 PLANTA3_BENCH_PHASE=report   …   (grátis: data/report.md)
//
// "Pela rota real": cada saída é um POST no handler de
// app/api/apresentar/humanized-plan/route.ts, em processo, com o mesmo
// multipart que o site manda (version=3, engine, expectedNodes). Só a
// autenticação é trocada (vi.mock abaixo) para o usuário de equipe do teste;
// portão do 3.0 (flag + equipe), débito, prompt, adaptadores, portão de tinta,
// retry, Storage, Histórico e estorno são os de produção.
//
// Retomável: (planta × motor) que já tem arquivo em data/outputs não é chamado de novo.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { loadEnvLocal } from '../../helpers/env-local'
import { HUMANIZED_PLAN_PROJECT_TYPES, type HumanizedPlanProjectType } from '@/lib/apresentar/config'
import { PLANTA3_ENGINES, planta3AttemptUsd, planta3Nodes, type Planta3EngineId } from '@/lib/planta3/config'
import { blindId } from '../../bench3/labels-page'
import { SpendCap } from '../../bench3/store'
import {
  BENCH_ENGINES, BENCH_PLANS, BENCH_SETTINGS, outputKey, planCost, reportMarkdown, reserveUsd,
  type Labels, type OutputMeta,
} from './logic'
import { buildPlanta3LabelsHtml, type BlindPlan } from './labels-page'

// Única troca em relação à produção: quem está chamando.
vi.mock('@/lib/auth/request-user', () => ({
  getRequestUser: async () => ({
    user: process.env.PLANTA3_BENCH_USER_ID
      ? { id: process.env.PLANTA3_BENCH_USER_ID, email: process.env.PLANTA3_BENCH_USER_EMAIL ?? null }
      : null,
    source: 'bearer',
  }),
}))

loadEnvLocal()

const ON = process.env.PLANTA3_BENCH === '1'
const PHASE = (process.env.PLANTA3_BENCH_PHASE ?? 'plan').trim()
const DATA = join(process.cwd(), 'tests', 'planta3', 'bench', 'data')
const DIRS = { inputs: join(DATA, 'inputs'), outputs: join(DATA, 'outputs'), blind: join(DATA, 'blind') }
const LEDGER = join(DATA, 'ledger.jsonl')
const LABELS = join(DATA, 'labels.json')
const MANIFEST = join(DIRS.inputs, 'manifest.json')
/** Plantas processadas ao mesmo tempo; os 3 motores de uma planta saem juntos
 *  (mesma janela de tempo para os três). */
const CONCURRENCY = Math.max(1, Math.min(4, Number(process.env.PLANTA3_BENCH_CONCURRENCY) || 2))

interface Plan { name: string; file: string; projectType: HumanizedPlanProjectType }

const safe = (s: string) => s.replace(/[^a-z0-9._-]+/gi, '-')
const metaPath = (key: string) => join(DIRS.outputs, `${key}.json`)
const pngPath = (key: string) => join(DIRS.outputs, `${key}.png`)
const readJson = <T,>(p: string): T | null => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) as T : null)
const mimeOf = (file: string) => ({ '.png': 'image/png', '.webp': 'image/webp' } as Record<string, string>)[extname(file).toLowerCase()] ?? 'image/jpeg'

function listPlans(): Plan[] {
  if (!existsSync(DIRS.inputs)) return []
  const manifest = readJson<Record<string, { projectType?: string }>>(MANIFEST) ?? {}
  const valid = new Set(HUMANIZED_PLAN_PROJECT_TYPES.map(t => t.id as string))
  return readdirSync(DIRS.inputs)
    .filter(f => /\.(png|jpe?g|webp)$/i.test(f))
    .sort()
    .map(f => {
      const pt = manifest[f]?.projectType
      if (pt && !valid.has(pt)) throw new Error(`manifest.json: projectType inválido "${pt}" em ${f}`)
      return { name: safe(f.replace(/\.[^.]+$/, '')), file: join(DIRS.inputs, f), projectType: (pt ?? 'apartamento') as HumanizedPlanProjectType }
    })
}

function approvedCap(estimateUsd: number): SpendCap {
  const cap = Number(process.env.PLANTA3_BENCH_APPROVE_USD)
  if (!Number.isFinite(cap) || cap <= 0) {
    throw new Error(`fase paga sem PLANTA3_BENCH_APPROVE_USD. Estimativa desta execução: US$ ${estimateUsd.toFixed(2)} — nada foi chamado`)
  }
  if (estimateUsd > cap) throw new Error(`estimativa US$ ${estimateUsd.toFixed(2)} acima do teto aprovado US$ ${cap.toFixed(2)} — nada foi chamado`)
  console.log(`[planta3] teto aprovado US$ ${cap.toFixed(2)} · estimativa (todas com retry) US$ ${estimateUsd.toFixed(2)}`)
  return new SpendCap(cap)
}

async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  let failure: unknown = null
  const worker = async () => {
    while (next < items.length && !failure) {
      const item = items[next++]
      try { await fn(item) } catch (err) { failure = err }
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker))
  if (failure) throw failure
}

// ── Fases ───────────────────────────────────────────────────────────────────

function printPlan(plans: number) {
  const p = planCost(plans)
  console.log(`\n[planta3] ${plans} plantas × ${BENCH_ENGINES.length} motores = ${p.outputs} saídas (uma chamada à rota por saída)`)
  console.log('  motor              chamadas   1 tentativa   todas c/ retry   pior caso c/ hedge')
  for (const l of p.lines) {
    console.log(`  ${PLANTA3_ENGINES[l.engine].name.padEnd(18)} ${String(l.calls).padStart(8)}   US$ ${l.baseUsd.toFixed(2).padStart(6)}    US$ ${l.retryUsd.toFixed(2).padStart(6)}       US$ ${l.hedgeUsd.toFixed(2).padStart(6)}${l.verified ? '' : '   (preço por token, estimativa)'}`)
  }
  console.log(`  TOTAL                         US$ ${p.baseUsd.toFixed(2).padStart(6)}    US$ ${p.retryUsd.toFixed(2).padStart(6)}       US$ ${p.hedgeUsd.toFixed(2).padStart(6)}`)
  console.log(`  Teto sugerido: PLANTA3_BENCH_APPROVE_USD=${Math.ceil(p.retryUsd + 1.5)}`)
  const nodes = BENCH_ENGINES.reduce((a, e) => a + plans * planta3Nodes(e), 0)
  console.log(`  Nodes debitados da conta de equipe (estornados em falha): ${nodes}`)
  console.log(`  Opções iguais para todas: estilo ${BENCH_SETTINGS.style}, nível ${BENCH_SETTINGS.level}, 2K, PNG, mesmo prompt\n`)
  return p
}

async function phaseCheck(plans: Plan[]) {
  for (const k of ['FAL_KEY', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'PLANTA3_BENCH_USER_ID']) {
    console.log(`  ${process.env[k] ? 'ok   ' : 'FALTA'}  ${k}`)
  }
  // Valores não secretos: dizem por qual provider cada motor vai sair.
  for (const k of ['IMAGE_PROVIDER_PRIMARY', 'IMAGE_PROVIDER_FALLBACK', 'IMAGE_GCP_HEDGE_MS', 'SEEDREAM_ROUTE']) {
    console.log(`  rota   ${k}=${process.env[k] ?? '(padrão)'}`)
  }
  console.log(`  chave  ARK_API_KEY ${process.env.ARK_API_KEY ? 'presente' : 'ausente'} · GOOGLE_VERTEX_PROJECT ${process.env.GOOGLE_VERTEX_PROJECT ? 'presente' : 'ausente'}`)
  console.log(`  plantas: ${plans.length} em tests/planta3/bench/data/inputs (esperado ${BENCH_PLANS})`)
  for (const p of plans) console.log(`    ${p.name} · ${p.projectType}`)

  if (process.env.PLANTA3_BENCH_USER_ID && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    const { createAdminClient } = await import('@/lib/supabase/admin')
    const { canUsePlanta3 } = await import('@/lib/planta3/access')
    const { getPayerBalance } = await import('@/lib/workspaces/balance')
    const admin = createAdminClient()
    const user = { id: process.env.PLANTA3_BENCH_USER_ID, email: process.env.PLANTA3_BENCH_USER_EMAIL ?? null }
    process.env.PLANTA3_ENABLED = '1'
    console.log(`  equipe: ${(await canUsePlanta3(admin, user)) ? 'ok' : 'NÃO — o usuário do teste precisa ser equipe interna'}`)
    const need = BENCH_ENGINES.reduce((a, e) => a + plans.length * planta3Nodes(e), 0)
    const bal = await getPayerBalance(admin, user.id)
    console.log(`  saldo: ${bal.totalBalance} nodes (precisa de ${need} — o débito é real, a falha estorna)`)
  }
  printPlan(plans.length || BENCH_PLANS)
}

async function phaseGenerate(plans: Plan[]) {
  if (plans.length !== BENCH_PLANS && process.env.PLANTA3_BENCH_ANY_COUNT !== '1') {
    throw new Error(`o teste cego pede ${BENCH_PLANS} plantas; há ${plans.length}. (PLANTA3_BENCH_ANY_COUNT=1 libera outro número)`)
  }
  if (!process.env.PLANTA3_BENCH_USER_ID) throw new Error('PLANTA3_BENCH_USER_ID ausente (usuário de equipe do teste)')
  const todo = plans.filter(p => BENCH_ENGINES.some(e => !existsSync(metaPath(outputKey(p.name, e)))))
  const estimate = todo.reduce((a, p) => a + BENCH_ENGINES.filter(e => !existsSync(metaPath(outputKey(p.name, e)))).reduce((s, e) => s + reserveUsd(e), 0), 0)
  const cap = approvedCap(estimate)

  // A flag do 3.0 vale só neste processo; a env vem do .env.local antes do import.
  process.env.PLANTA3_ENABLED = '1'
  const { POST } = await import('@/app/api/apresentar/humanized-plan/route')
  const { NextRequest } = await import('next/server')

  const runOne = async (plan: Plan, engine: Planta3EngineId) => {
    const key = outputKey(plan.name, engine)
    if (existsSync(metaPath(key))) return
    const reserved = reserveUsd(engine)
    cap.reserve(reserved, `${key}`)
    const input = readFileSync(plan.file)
    const fd = new FormData()
    fd.append('image', new File([new Uint8Array(input)], `planta${extname(plan.file)}`, { type: mimeOf(plan.file) }))
    fd.append('projectType', plan.projectType)
    fd.append('style', BENCH_SETTINGS.style)
    fd.append('level', BENCH_SETTINGS.level)
    fd.append('options', JSON.stringify(BENCH_SETTINGS.options))
    fd.append('version', '3')
    fd.append('engine', engine)
    fd.append('expectedNodes', String(planta3Nodes(engine)))

    const started = Date.now()
    const res = await POST(new NextRequest('http://localhost/api/apresentar/humanized-plan', { method: 'POST', body: fd }))
    const wallMs = Date.now() - started
    const body = await res.json().catch(() => ({})) as {
      url?: string; error?: string; renderId?: string; prompt?: string; nodesCharged?: number
      generation?: { est_usd?: number; attempts?: number; ink_score?: number | null; attemptLog?: Array<{ provider: string }> }
    }
    let width: number | null = null, height: number | null = null
    if (res.ok && body.url) {
      const img = await fetch(body.url)
      if (!img.ok) throw new Error(`download da saída falhou: ${img.status}`)
      const buf = Buffer.from(await img.arrayBuffer())
      const sharp = (await import('sharp')).default
      const m = await sharp(buf).metadata()
      width = m.width ?? null; height = m.height ?? null
      writeFileSync(pngPath(key), await sharp(buf).png().toBuffer())
    }
    const gen: NonNullable<typeof body.generation> = body.generation ?? {}
    // Falha: a rota estornou os nodes, mas o provider pode ter cobrado a
    // tentativa. Presume 1 tentativa no fal (dado desconhecido não vira zero).
    const usd = res.ok ? Number(gen.est_usd ?? 0) : planta3AttemptUsd(engine, 1, 'fal')
    cap.settle(reserved, usd)
    const meta: OutputMeta = {
      key, plan: plan.name, engine, ok: res.ok && !!body.url, status: res.status,
      error: res.ok ? null : String(body.error ?? `HTTP ${res.status}`),
      wallMs, attempts: Number(gen.attempts ?? 0), usd, usdPresumed: !res.ok,
      inkScore: typeof gen.ink_score === 'number' ? gen.ink_score : null,
      nodesCharged: typeof body.nodesCharged === 'number' ? body.nodesCharged : null,
      providers: Array.isArray(gen.attemptLog) ? gen.attemptLog.map(a => a.provider) : [],
      width, height,
    }
    writeFileSync(metaPath(key), JSON.stringify({ ...meta, renderId: body.renderId ?? null, attemptLog: gen.attemptLog ?? null, prompt: body.prompt ?? null }, null, 2))
    appendFileSync(LEDGER, JSON.stringify({ at: new Date().toISOString(), key, engine, ok: meta.ok, status: res.status, usd, presumed: meta.usdPresumed, wallMs, attempts: meta.attempts }) + '\n')
    console.log(`[planta3] ${key}: ${meta.ok ? `ok · ${meta.attempts} tentativa(s) · ink ${meta.inkScore?.toFixed(3) ?? 'n/a'} · ${width}×${height}` : `ERRO ${res.status} ${meta.error}`} · ${(wallMs / 1000).toFixed(0)} s · US$ ${usd.toFixed(3)}`)
  }

  await pool(todo, CONCURRENCY, async plan => {
    // Os três motores da mesma planta saem juntos: mesma janela de carga nos providers.
    await Promise.all(BENCH_ENGINES.map(e => runOne(plan, e)))
  })
  console.log(`[planta3] gasto estimado da execução: US$ ${cap.total.toFixed(2)}`)
}

function loadMetas(plans: Plan[]): OutputMeta[] {
  return plans.flatMap(p => BENCH_ENGINES.map(e => readJson<OutputMeta>(metaPath(outputKey(p.name, e))))).filter((m): m is OutputMeta => !!m)
}

function phaseLabels(plans: Plan[]) {
  mkdirSync(DIRS.blind, { recursive: true })
  const blindPlans: BlindPlan[] = plans.map((p, i) => {
    const input = `orig-${i + 1}${extname(p.file).toLowerCase()}`
    copyFileSync(p.file, join(DIRS.blind, input))
    return {
      name: p.name,
      input: `blind/${input}`,
      outputs: BENCH_ENGINES.map(e => {
        const key = outputKey(p.name, e)
        const meta = readJson<OutputMeta>(metaPath(key))
        if (!meta) return null
        if (!meta.ok || !existsSync(pngPath(key))) return { key, png: null }
        const file = `${blindId(key)}.png`
        copyFileSync(pngPath(key), join(DIRS.blind, file))
        return { key, png: `blind/${file}` }
      }).filter((o): o is { key: string; png: string | null } => o !== null),
    }
  }).filter(p => p.outputs.length > 0)
  writeFileSync(join(DATA, 'labels.html'), buildPlanta3LabelsHtml(blindPlans))
  console.log(`[planta3] ${join(DATA, 'labels.html')} — ${blindPlans.length} plantas. Exporte o labels.json para ${LABELS}`)
}

function phaseReport(plans: Plan[]) {
  const labels = readJson<Labels>(LABELS) ?? { version: 1, outputs: {} }
  const md = reportMarkdown(loadMetas(plans), labels)
  writeFileSync(join(DATA, 'report.md'), md)
  console.log(md)
}

describe.runIf(ON)(`teste cego da Planta 3.0 — fase ${PHASE}`, () => {
  it(PHASE, async () => {
    mkdirSync(DIRS.inputs, { recursive: true })
    mkdirSync(DIRS.outputs, { recursive: true })
    const plans = listPlans()
    if (PHASE === 'plan') printPlan(plans.length || BENCH_PLANS)
    else if (PHASE === 'check') await phaseCheck(plans)
    else if (PHASE === 'generate') await phaseGenerate(plans)
    else if (PHASE === 'labels') phaseLabels(plans)
    else if (PHASE === 'report') phaseReport(plans)
    else throw new Error(`fase desconhecida: ${PHASE}`)
    expect(true).toBe(true)
  }, 3 * 60 * 60 * 1000)
})
