// scripts/bakeoff/run.ts
//
// Bake-off de motores da SpaceNode 3.5 — execução.
// Spec: claude/SpaceNode_Motores_3.5_BakeOff_Spec_Dez2026.md (Project SPACENODE).
//
// ⚠️ GASTA DINHEIRO DE VERDADE nos fornecedores (Vertex, ModelArk, fal,
// OpenAI). Teto rígido de US$ 80 somando todas as rodadas
// (bakeoff-output/ledger.json); o script para ao atingir.
//
// O que este script NÃO faz, por construção:
//   • não chama nenhuma rota de produção (nenhum /api/*);
//   • não debita nodes (o cliente do banco recusa qualquer rpc);
//   • não escreve no banco (o cliente recusa tudo que não é GET);
//   • não sobe imagem para o Storage de produção nem para o repositório —
//     tudo fica em bakeoff-output/, que está no .gitignore.
//
// Uso (na raiz do projeto, com .env.local):
//   npx tsx scripts/bakeoff/run.ts --smoke --dry-run   confere casos, chaves e custo, sem gerar
//   npx tsx scripts/bakeoff/run.ts --smoke             rodada de fumaça: 2 casos × 2 motores × 1 seed
//   npx tsx scripts/bakeoff/run.ts --probe             1 caso nos outros 5 motores (confere ids e acesso)
//   npx tsx scripts/bakeoff/run.ts                     rodada completa: 28 × 7 × 2
//
// Opções:
//   --run=<nome>        pasta da rodada em bakeoff-output/ (padrão: smoke | probe | full)
//   --cases=<lista>     ids, prefixos de 8 caracteres ou blocos (A,B,…)
//   --engines=<lista>   vega,quasar,nb3,nb21,seedream55,mai27,gpt26
//   --seeds=<1|2>       quantas das seeds fixas usar
//   --max-usd=<valor>   baixa o teto desta execução (nunca passa de 80)
//   --retry-failed      tenta de novo o que falhou (o que deu certo nunca é refeito)
//   --no-score          não mede nem monta o relatório no fim
//   --no-audit          mede sem a auditoria semântica (grátis)
//
// A execução é retomável: cada geração grava o próprio result.json e uma
// segunda chamada pula o que já existe.

import fs from 'node:fs'
import path from 'node:path'
import { arg, flag, list, loadEnv, missingCoreKeys, missingKeys, readJson, runDir, type Route } from './lib/env'
import { ENGINES, ENGINE_ORDER, SEEDS, AUDIT_EST_USD, isEngineId, type BakeoffEngineId } from './engines'
import type { CaseDef, CaseSnapshot } from './lib/cases'
import type { GenResult } from './lib/generate'

interface Job { c: CaseSnapshot; engine: BakeoffEngineId; seed: number; dir: string }

function pickCases(all: CaseDef[], wanted: string[] | undefined): CaseDef[] {
  if (!wanted) return all
  const picked = all.filter(c => wanted.some(w => w === c.id || (w.length === 1 && w.toUpperCase() === c.block) || (w.length >= 8 && c.id.startsWith(w))))
  const unknown = wanted.filter(w => !all.some(c => w === c.id || (w.length === 1 && w.toUpperCase() === c.block) || (w.length >= 8 && c.id.startsWith(w))))
  if (unknown.length) throw new Error(`caso(s) fora do cases.json: ${unknown.join(', ')}`)
  return picked
}

async function main(): Promise<number> {
  loadEnv()
  const { loadCasesFile, loadCase } = await import('./lib/cases')
  const { Budget, BudgetExceededError } = await import('./lib/budget')
  const file = loadCasesFile()

  const smoke = flag('smoke'), probe = flag('probe'), dryRun = flag('dry-run')
  if (smoke && probe) throw new Error('use --smoke ou --probe, não os dois')
  const run = arg('run') || (smoke ? 'smoke' : probe ? 'probe' : 'full')
  const defaults = smoke
    ? { cases: file.smoke.cases, engines: file.smoke.engines, seeds: file.smoke.seeds }
    : probe
      ? { cases: [file.smoke.cases[file.smoke.cases.length - 1]], engines: ENGINE_ORDER.filter(e => !file.smoke.engines.includes(e)), seeds: 1 }
      : { cases: undefined, engines: ENGINE_ORDER as string[], seeds: SEEDS.length }

  const engineIds = (list('engines') ?? defaults.engines).map(e => {
    if (!isEngineId(e)) throw new Error(`motor desconhecido: ${e} (use ${ENGINE_ORDER.join(', ')})`)
    return e
  })
  const seedCount = Math.max(1, Math.min(SEEDS.length, Number(arg('seeds')) || defaults.seeds))
  const seeds = SEEDS.slice(0, seedCount)
  const defs = pickCases(file.cases, list('cases') ?? defaults.cases)
  const audit = !flag('no-audit')
  const withScore = !flag('no-score')

  // ── Chaves: só nomes, nunca valores ─────────────────────────────────────────
  const missing = [
    ...missingCoreKeys({ audit: audit && withScore }),
    ...[...new Set(engineIds.map(e => ENGINES[e].route))].flatMap(r => missingKeys(r).map(k => `${k} (rota ${r})`)),
  ]
  if (missing.length) {
    console.error(`[bakeoff] faltam no .env.local:\n  - ${missing.join('\n  - ')}`)
    return 1
  }

  // ── Casos: leitura do banco + download dos prints ──────────────────────────
  const root = runDir(run)
  const cases: CaseSnapshot[] = []
  const skipped: { id: string; reason: string }[] = []
  for (const def of defs) {
    try {
      cases.push(await loadCase(def, { refresh: flag('refresh-cases') }))
    } catch (err) {
      skipped.push({ id: def.id, reason: (err as Error).message })
      console.warn(`[bakeoff] caso ${def.id.slice(0, 8)} (${def.block}) fora: ${(err as Error).message}`)
    }
  }
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(path.join(root, 'skipped-cases.json'), JSON.stringify(skipped, null, 2))
  if (!cases.length) {
    console.error('[bakeoff] nenhum caso pôde ser carregado — nada a fazer. Confira a conexão com o banco e os motivos acima.')
    return 1
  }

  // ── Plano ───────────────────────────────────────────────────────────────────
  const retryFailed = flag('retry-failed')
  const jobs: Job[] = []
  let already = 0
  for (const c of cases) for (const engine of engineIds) for (const seed of seeds) {
    const dir = path.join(root, 'gen', c.id, engine, `s${seed}`)
    const previous = readJson<GenResult>(path.join(dir, 'result.json'))
    if (previous && (previous.ok || !retryFailed)) { already++; continue }
    jobs.push({ c, engine, seed, dir })
  }
  const budget = new Budget(Number(arg('max-usd')) || undefined)
  const estGen = jobs.reduce((sum, j) => sum + ENGINES[j.engine].estUsd, 0)
  const estAudit = audit && withScore ? (jobs.length + already) * AUDIT_EST_USD : 0
  console.log(
    `[bakeoff] rodada "${run}": ${cases.length} caso(s) × ${engineIds.length} motor(es) × ${seeds.length} seed(s) = ` +
    `${cases.length * engineIds.length * seeds.length} gerações (${already} já feitas, ${jobs.length} a fazer)`,
  )
  console.log(`[bakeoff] motores: ${engineIds.map(e => `${e}→${ENGINES[e].model} [${ENGINES[e].route}, perfil ${ENGINES[e].promptProfile}]`).join(' · ')}`)
  console.log(`[bakeoff] custo estimado desta execução: ~US$ ${(estGen + estAudit).toFixed(2)} · já gasto: US$ ${budget.spent.toFixed(2)} · teto: US$ ${budget.cap.toFixed(2)}`)

  const { buildRequest, generateOnce } = await import('./lib/generate')
  if (dryRun) {
    // Monta os pedidos (prompt, imagens, parâmetros) sem chamar fornecedor.
    for (const c of cases) for (const engine of engineIds) {
      const req = await buildRequest(c, ENGINES[engine])
      console.log(
        `[dry-run] ${c.id.slice(0, 8)} (${c.block}) ${engine.padEnd(10)} imagens=${req.images.length} mapa_de_bordas=${req.edgeMapUsed ? 'sim' : 'não'} ` +
        `canvas=${req.frame ? req.frame.aspectRatio : 'do print'} prompt=${req.promptSource} ${req.prompt.trim().split(/\s+/).length} palavras` +
        (req.deviations.length ? ` · desvios: ${req.deviations.length}` : ''),
      )
    }
    console.log('[dry-run] nenhuma chamada paga foi feita.')
    return 0
  }

  // ── Execução: uma raia por fornecedor, em série dentro da raia ─────────────
  // Em série no Vertex também protege da cota (os 429 do Vega em produção).
  const lanes = new Map<Route, Job[]>()
  for (const job of jobs) {
    const route = ENGINES[job.engine].route
    lanes.set(route, [...(lanes.get(route) ?? []), job])
  }
  let stopped: string | null = null
  const done: GenResult[] = []
  await Promise.all([...lanes.values()].map(async lane => {
    for (const job of lane) {
      if (stopped) return
      try {
        const r = await generateOnce({ run, dir: job.dir, c: job.c, engine: ENGINES[job.engine], seed: job.seed, budget })
        done.push(r)
        console.log(
          `[${r.ok ? 'ok' : 'FALHA'}] ${r.caseId.slice(0, 8)} (${r.block}) ${r.engine.padEnd(10)} s${r.seed} ` +
          `${r.latencyMs !== null ? `${(r.latencyMs / 1000).toFixed(1)}s` : '—'} US$ ${(r.usd ?? 0).toFixed(3)}${r.usdSource === 'estimate' ? ' (est.)' : ''} ` +
          (r.ok && r.output ? `${r.output.width}×${r.output.height}${r.productionWouldReject ? ' · formato fora do pedido' : ''}` : `${r.errorKind}: ${r.error}`),
        )
      } catch (err) {
        if (err instanceof BudgetExceededError) { stopped = err.message; return }
        throw err
      }
    }
  }))

  const ok = done.filter(r => r.ok).length
  console.log(`[bakeoff] ${ok}/${done.length} gerações desta execução deram certo · gasto total: US$ ${budget.spent.toFixed(2)} de ${budget.cap.toFixed(2)}`)
  if (stopped) console.error(`[bakeoff] ${stopped}`)

  if (withScore) {
    const { scoreRun } = await import('./score')
    const { buildReport } = await import('./report')
    try {
      await scoreRun(run, { audit, force: false, budget })
    } catch (err) {
      if (!(err instanceof BudgetExceededError)) throw err
      stopped = err.message
      console.error(`[bakeoff] ${err.message}`)
    }
    const report = await buildReport(run)
    console.log(`[bakeoff] relatório cego: ${report.html} (${report.pairs} pares)`)
    console.log(`[bakeoff] resumo: ${report.summary}`)
  }
  return stopped ? 2 : done.length > 0 && ok === 0 ? 1 : 0
}

main().then(code => process.exit(code)).catch(err => {
  console.error(`[bakeoff] ${(err as Error).message}`)
  process.exit(1)
})
