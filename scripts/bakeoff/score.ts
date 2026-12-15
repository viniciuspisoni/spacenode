// scripts/bakeoff/score.ts
//
// Mede qualquer par print/saída com as réguas de produção, sem duplicar lógica:
//   • geometry score clássico (lib/ai/fidelity/geometry-score) — o que a
//     produção grava — e o ALINHADO (lib/ai/fidelity/geometry-align), que
//     corrige o falso negativo de formato achado na Fase 0;
//   • ink score nas plantas (lib/ai/fidelity/ink-score), a régua da Planta;
//   • auditoria semântica de preservação (lib/spaces/preserve-validate), a
//     mesma chamada de visão do /api/generate.
//
// Uso (na raiz do projeto, com .env.local):
//   npx tsx scripts/bakeoff/score.ts --run=smoke            mede a rodada
//   npx tsx scripts/bakeoff/score.ts --run=smoke --force    mede de novo
//   npx tsx scripts/bakeoff/score.ts --run=smoke --no-audit só as réguas locais (grátis)
//   npx tsx scripts/bakeoff/score.ts --input=a.jpg --output=b.png [--no-audit]
//                                                           par avulso, JSON no terminal

import fs from 'node:fs'
import path from 'node:path'
import { arg, flag, loadEnv, missingCoreKeys, readJson, runDir, writeJson } from './lib/env'
import { AUDIT_EST_USD } from './engines'
import type { Budget } from './lib/budget'
import type { CaseSnapshot } from './lib/cases'
import type { GenResult } from './lib/generate'
import type { AlignedGeometryScore } from '@/lib/ai/fidelity/geometry-align'
import type { InkScoreBreakdown } from '@/lib/ai/fidelity/ink-score'
import type { PreservationCheck } from '@/lib/spaces/preserve-validate'

export interface ScoreFile {
  scoredAt: string
  geometry: AlignedGeometryScore | null
  ink: InkScoreBreakdown | null
  audit: PreservationCheck | null
  auditStatus: 'completed' | 'unavailable' | 'skipped'
  /** A auditoria recebeu o inventário de materiais do print (casos de preservação). */
  auditWithInventory: boolean
  error: string | null
}

const mimeOf = (file: string) => (/\.png$/i.test(file) ? 'image/png' : /\.webp$/i.test(file) ? 'image/webp' : 'image/jpeg')
const dataUrl = (buffer: Buffer, mime: string) => `data:${mime};base64,${buffer.toString('base64')}`

export async function scorePair(args: {
  input: Buffer
  inputMime: string
  output: Buffer
  kind: CaseSnapshot['kind']
  audit: boolean
  level?: string | null
  materialInventory?: unknown
}): Promise<ScoreFile> {
  const out: ScoreFile = {
    scoredAt: new Date().toISOString(), geometry: null, ink: null,
    audit: null, auditStatus: 'skipped', auditWithInventory: false, error: null,
  }
  try {
    if (args.kind === 'planta') {
      const { computeInkScore } = await import('@/lib/ai/fidelity/ink-score')
      out.ink = await computeInkScore(args.input, args.output)
    }
    const { computeAlignedGeometryScore } = await import('@/lib/ai/fidelity/geometry-align')
    out.geometry = await computeAlignedGeometryScore(args.input, args.output)
  } catch (err) {
    out.error = String((err as Error).message ?? err).slice(0, 300)
  }
  if (args.audit) {
    const { checkArchitecturalPreservation } = await import('@/lib/spaces/preserve-validate')
    const level = args.level === 'ARCHITECTURAL_DNA_LOCK' || args.level === 'CONTROLLED_EXPLORATION' ? args.level : 'STRICT_SOURCE_LOCK'
    out.auditWithInventory = args.materialInventory !== undefined
    // Nunca lança: falha vira null (mesmo contrato da produção).
    out.audit = await checkArchitecturalPreservation(
      dataUrl(args.input, args.inputMime), dataUrl(args.output, 'image/png'),
      level,
      { materialInventory: args.materialInventory },
    )
    out.auditStatus = out.audit ? 'completed' : 'unavailable'
  }
  return out
}

/** Inventário de materiais para a auditoria: só em preservação pura, como a rota. */
async function inventoryFor(c: CaseSnapshot): Promise<unknown> {
  if (c.kind !== 'render' || !c.config) return undefined
  const { hasCurrentMaterialAnalysis } = await import('@/lib/ai/material-inventory')
  const { isMaterialPreservationRequest } = await import('@/lib/prompts')
  const briefing = c.config.briefing
  const refs = c.images.filter(i => i.role === 'material').length
  const preserving = isMaterialPreservationRequest({
    materials: c.config.materials as never, projectType: c.projectType, refinementText: c.userPrompt ?? undefined,
  }, refs)
  return hasCurrentMaterialAnalysis(briefing) && preserving
    ? (briefing as { material_inventory?: unknown }).material_inventory
    : undefined
}

export function listResults(run: string): { dir: string; result: GenResult }[] {
  const root = path.join(runDir(run), 'gen')
  const found: { dir: string; result: GenResult }[] = []
  if (!fs.existsSync(root)) return found
  for (const caseId of fs.readdirSync(root)) {
    for (const engine of fs.readdirSync(path.join(root, caseId))) {
      for (const seed of fs.readdirSync(path.join(root, caseId, engine))) {
        const dir = path.join(root, caseId, engine, seed)
        const result = readJson<GenResult>(path.join(dir, 'result.json'))
        if (result) found.push({ dir, result })
      }
    }
  }
  return found
}

export async function scoreRun(run: string, opts: { audit: boolean; force: boolean; budget: Budget }): Promise<{ scored: number; audits: number; unavailable: number }> {
  const { caseDir } = await import('./lib/cases')
  let scored = 0, audits = 0, unavailable = 0
  for (const { dir, result } of listResults(run)) {
    if (!result.ok || !result.output) continue
    const file = path.join(dir, 'score.json')
    const previous = readJson<ScoreFile>(file)
    const needsAudit = opts.audit && previous?.auditStatus !== 'completed'
    if (previous && !opts.force && !needsAudit) continue

    const c = readJson<CaseSnapshot>(path.join(caseDir(result.caseId), 'case.json'))
    const input = c?.images.find(i => i.role === 'input')
    if (!c || !input) continue
    const release = opts.audit ? opts.budget.reserve(AUDIT_EST_USD) : null
    try {
      const score = await scorePair({
        input: fs.readFileSync(input.file), inputMime: input.mime || mimeOf(input.file),
        output: fs.readFileSync(result.output.file),
        kind: c.kind, audit: opts.audit, level: c.preservationLevel,
        materialInventory: opts.audit ? await inventoryFor(c) : undefined,
      })
      writeJson(file, score)
      scored++
      if (opts.audit) {
        audits++
        if (score.auditStatus === 'unavailable') unavailable++
        opts.budget.record({ run, kind: 'audit', engine: result.engine, caseId: result.caseId, usd: AUDIT_EST_USD, source: 'estimate' })
      }
      const geo = score.geometry
      console.log(
        `[score] ${result.caseId.slice(0, 8)} ${result.engine.padEnd(10)} s${result.seed} ` +
        `geo=${geo ? geo.raw.score.toFixed(2) : 'n/d'} alinhado=${geo ? geo.aligned.score.toFixed(2) : 'n/d'}` +
        (geo && geo.alignment !== 'none' ? ` (${geo.alignment}, cobre ${(geo.coverage * 100).toFixed(0)}%)` : '') +
        (score.ink ? ` ink=${score.ink.score.toFixed(2)}` : '') +
        ` sem=${score.audit ? score.audit.score.toFixed(2) : score.auditStatus}` +
        (score.audit?.attributes?.materiais !== undefined ? ` mat=${score.audit.attributes.materiais.toFixed(2)}` : ''),
      )
    } finally {
      release?.()
    }
  }
  return { scored, audits, unavailable }
}

async function main(): Promise<void> {
  loadEnv()
  const audit = !flag('no-audit')
  const inputFile = arg('input'), outputFile = arg('output')
  if (inputFile && outputFile) {
    if (audit && missingCoreKeys({ audit }).some(k => k.startsWith('GEMINI'))) throw new Error('auditoria semântica sem chave do Gemini no .env.local (ou use --no-audit)')
    const kind = arg('kind') === 'planta' ? 'planta' : 'render'
    const score = await scorePair({
      input: fs.readFileSync(inputFile), inputMime: mimeOf(inputFile), output: fs.readFileSync(outputFile), kind, audit,
    })
    console.log(JSON.stringify(score, null, 2))
    return
  }
  const run = arg('run')
  if (!run) throw new Error('uso: score.ts --run=<rodada> [--force] [--no-audit]   ou   --input=<print> --output=<render>')
  const missing = missingCoreKeys({ audit }).filter(k => audit || !k.startsWith('GEMINI'))
  if (audit && missing.length) throw new Error(`faltam no .env.local: ${missing.join(', ')}`)
  const { Budget } = await import('./lib/budget')
  const budget = new Budget(Number(arg('max-usd')) || undefined)
  const done = await scoreRun(run, { audit, force: flag('force'), budget })
  console.log(`[score] ${done.scored} medidos · ${done.audits} auditorias (${done.unavailable} indisponíveis) · gasto total US$ ${budget.spent.toFixed(2)} de ${budget.cap}`)
}

if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
  main().catch(err => { console.error(`[score] ${(err as Error).message}`); process.exit(1) })
}
