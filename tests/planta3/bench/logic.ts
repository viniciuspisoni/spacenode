// Teste cego da Planta Humanizada 3.0 — contas puras (sem rede, sem fs).
// Testado em tests/planta3/bench/logic.test.ts; usado pelo runner bench.test.ts.
//
// Desenho (docs/PLANTA-HUMANIZADA-3.0.md):
//   12 plantas × 3 motores (Vega = controle, Nano Banana 2.1, Seedream 5.5),
//   uma chamada à rota real por (planta × motor), com a mesma resolução, o
//   mesmo prompt e as mesmas opções. O retry do portão de tinta acontece DENTRO
//   da rota e entra no custo e na latência.
//
// Critério: geometria ou circulação alterada REPROVA a saída. Entre as
// aprovadas: acabamento (1–5), latência e custo por planta utilizável
// (todo o gasto do motor, retries e falhas inclusos, ÷ plantas aprovadas),
// contra a régua de 80% de margem no Essence anual.

import {
  PLANTA3_ENGINES, PLANTA3_ENGINE_ORDER, PLANTA3_PRICED_ATTEMPTS, planta3AttemptUsd, planta3Margin, planta3Nodes,
  type Planta3EngineId,
} from '@/lib/planta3/config'
import { nodesForUsd } from '@/lib/render3/config'
import { HUMANIZED_PLAN_DEFAULT_OPTIONS, type HumanizedPlanOptions, type HumanizedPlanLevel, type HumanizedPlanStyle } from '@/lib/apresentar/config'
import { wilson } from '../../bench3/economics'
import { blindId } from '../../bench3/labels-page'

export const BENCH_PLANS = 12
export const BENCH_ENGINES: readonly Planta3EngineId[] = PLANTA3_ENGINE_ORDER

/** As MESMAS opções para todas as chamadas (só o tipo de projeto vem da planta). */
export interface BenchSettings {
  style: HumanizedPlanStyle
  level: HumanizedPlanLevel
  options: HumanizedPlanOptions
}
export const BENCH_SETTINGS: BenchSettings = {
  // Os padrões que o usuário vê ao abrir a ferramenta.
  style: 'imobiliario_premium',
  level: 'equilibrado',
  options: HUMANIZED_PLAN_DEFAULT_OPTIONS,
}

export const outputKey = (plan: string, engine: string) => `${plan}--${engine}`

// ── Custo ───────────────────────────────────────────────────────────────────

export interface CostLine {
  engine: Planta3EngineId
  calls: number
  /** 1 tentativa por planta, no fal (rota mais cara). */
  baseUsd: number
  /** Toda planta usando o retry do portão (2 tentativas, mapa de bordas no 2º). */
  retryUsd: number
  /** Pior caso absoluto: toda tentativa também cobrada pelo hedge/fallback. */
  hedgeUsd: number
  verified: boolean
}

function hedgePartner(e: Planta3EngineId): 'gcp' | 'ark' {
  return e === 'seedream55' ? 'ark' : 'gcp'
}

export function planCost(plans = BENCH_PLANS, engines: readonly Planta3EngineId[] = BENCH_ENGINES): { lines: CostLine[]; baseUsd: number; retryUsd: number; hedgeUsd: number; outputs: number } {
  const lines = engines.map(engine => {
    let retry = 0, hedge = 0
    for (let a = 1; a <= PLANTA3_PRICED_ATTEMPTS; a++) {
      retry += planta3AttemptUsd(engine, a, 'fal')
      hedge += planta3AttemptUsd(engine, a, 'fal') + planta3AttemptUsd(engine, a, hedgePartner(engine))
    }
    return {
      engine, calls: plans,
      baseUsd: plans * planta3AttemptUsd(engine, 1, 'fal'),
      retryUsd: plans * retry,
      hedgeUsd: plans * hedge,
      verified: PLANTA3_ENGINES[engine].priceVerified,
    }
  })
  const sum = (k: 'baseUsd' | 'retryUsd' | 'hedgeUsd') => lines.reduce((a, l) => a + l[k], 0)
  return { lines, baseUsd: sum('baseUsd'), retryUsd: sum('retryUsd'), hedgeUsd: sum('hedgeUsd'), outputs: plans * engines.length }
}

/** Reserva do teto por chamada: todas as tentativas cobertas, no fal. */
export function reserveUsd(engine: Planta3EngineId): number {
  let usd = 0
  for (let a = 1; a <= PLANTA3_PRICED_ATTEMPTS; a++) usd += planta3AttemptUsd(engine, a, 'fal')
  return usd
}

// ── Saídas e rótulos ────────────────────────────────────────────────────────

/** O que o runner grava por (planta × motor). */
export interface OutputMeta {
  key: string
  plan: string
  engine: Planta3EngineId
  ok: boolean
  status: number
  error: string | null
  /** Latência de parede da chamada à rota (upload, tentativas, portão, banco). */
  wallMs: number
  attempts: number
  /** US$ estimado da chamada (resposta da rota; falha = 1 tentativa no fal, presumida). */
  usd: number
  usdPresumed: boolean
  inkScore: number | null
  nodesCharged: number | null
  providers: string[]
  width: number | null
  height: number | null
}

export const GEOMETRY_REASONS = ['parede', 'porta', 'janela', 'escada', 'comodo', 'proporcao'] as const
export const CIRCULATION_REASONS = ['porta_bloqueada', 'corredor_obstruido', 'escada_obstruida'] as const

export interface OutputLabel {
  geometry: 'ok' | 'fail' | null
  geometryReasons: string[]
  circulation: 'ok' | 'fail' | null
  circulationReasons: string[]
  /** 1–5, só vale para saída aprovada. */
  finish: number | null
  note: string
}

export interface Labels { version: 1; outputs: Record<string, OutputLabel> }

export function isApproved(l: OutputLabel | undefined): boolean {
  return !!l && l.geometry === 'ok' && l.circulation === 'ok'
}

export function isComplete(l: OutputLabel | undefined): boolean {
  return !!l && l.geometry !== null && l.circulation !== null && (!isApproved(l) || l.finish !== null)
}

// ── Relatório ───────────────────────────────────────────────────────────────

const percentile = (xs: number[], p: number): number | null => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]
}

export interface EngineSummary {
  engine: Planta3EngineId
  name: string
  role: 'controle' | 'candidato'
  outputs: number
  generated: number
  labeled: number
  approved: number
  approvalRate: number
  approvalCi: { lo: number; hi: number }
  geometryFails: number
  circulationFails: number
  reasons: Record<string, number>
  finishMean: number | null
  wallP50: number | null
  wallP90: number | null
  attemptsMean: number | null
  retryRate: number | null
  totalUsd: number
  usdPerOutput: number
  /** Todo o gasto do motor ÷ plantas aprovadas. null sem aprovação. */
  usdPerUsable: number | null
  /** Nodes que fecham 80% no Essence anual para uma planta utilizável. */
  nodesPerUsableAt80: number | null
  /** Preço por clique configurado (planta3Nodes) e sua margem no custo médio medido. */
  nodesPerClick: number
  marginPerClick: number
}

export function summarize(metas: OutputMeta[], labels: Labels, engines: readonly Planta3EngineId[] = BENCH_ENGINES): EngineSummary[] {
  return engines.map(engine => {
    const ms = metas.filter(m => m.engine === engine)
    const gen = ms.filter(m => m.ok)
    const lab = gen.map(m => labels.outputs[blindId(m.key)]).filter(isComplete)
    const approved = gen.filter(m => isApproved(labels.outputs[blindId(m.key)]))
    const reasons: Record<string, number> = {}
    let geometryFails = 0, circulationFails = 0
    for (const m of gen) {
      const l = labels.outputs[blindId(m.key)]
      if (!l) continue
      if (l.geometry === 'fail') geometryFails++
      if (l.circulation === 'fail') circulationFails++
      for (const r of [...l.geometryReasons, ...l.circulationReasons]) reasons[r] = (reasons[r] ?? 0) + 1
    }
    const finishes = approved.map(m => labels.outputs[blindId(m.key)]!.finish).filter((f): f is number => typeof f === 'number')
    const totalUsd = ms.reduce((a, m) => a + m.usd, 0)
    const ci = wilson(approved.length, ms.length)
    const usdPerUsable = approved.length ? totalUsd / approved.length : null
    const nodesPerClick = planta3Nodes(engine)
    return {
      engine,
      name: PLANTA3_ENGINES[engine].name,
      role: PLANTA3_ENGINES[engine].role,
      outputs: ms.length,
      generated: gen.length,
      labeled: lab.length,
      approved: approved.length,
      // Falha de geração conta como reprovada: a planta não chegou ao cliente.
      approvalRate: ms.length ? approved.length / ms.length : 0,
      approvalCi: { lo: ci.lo, hi: ci.hi },
      geometryFails,
      circulationFails,
      reasons,
      finishMean: finishes.length ? finishes.reduce((a, b) => a + b, 0) / finishes.length : null,
      wallP50: percentile(ms.map(m => m.wallMs), 0.5),
      wallP90: percentile(ms.map(m => m.wallMs), 0.9),
      attemptsMean: gen.length ? gen.reduce((a, m) => a + m.attempts, 0) / gen.length : null,
      retryRate: gen.length ? gen.filter(m => m.attempts > 1).length / gen.length : null,
      totalUsd,
      usdPerOutput: ms.length ? totalUsd / ms.length : 0,
      usdPerUsable,
      nodesPerUsableAt80: usdPerUsable === null ? null : nodesForUsd(usdPerUsable),
      nodesPerClick,
      marginPerClick: ms.length ? planta3Margin(nodesPerClick, totalUsd / ms.length) : 0,
    }
  })
}

/**
 * Leitura sugerida (a decisão é do dono, depois de olhar as plantas):
 *   1. fora quem não teve nenhuma planta aprovada;
 *   2. fora quem aprovou menos plantas que o controle (geometria e circulação
 *      não podem piorar em relação ao que existe hoje);
 *   3. entre os que sobram, maior acabamento médio; empate dentro de 0,25
 *      ponto vai para o menor custo por planta utilizável, e depois para a
 *      menor latência p50.
 */
export function suggestDefault(summary: EngineSummary[]): { engine: Planta3EngineId | null; why: string } {
  const control = summary.find(s => s.role === 'controle')
  const pool = summary.filter(s => s.approved > 0 && (!control || s.approved >= control.approved))
  if (!pool.length) return { engine: null, why: 'nenhum motor aprovou ao menos tantas plantas quanto o controle' }
  const best = Math.max(...pool.map(s => s.finishMean ?? 0))
  const tied = pool.filter(s => best - (s.finishMean ?? 0) <= 0.25 + 1e-9)
  tied.sort((a, b) => (a.usdPerUsable ?? Infinity) - (b.usdPerUsable ?? Infinity) || (a.wallP50 ?? Infinity) - (b.wallP50 ?? Infinity))
  const pick = tied[0]
  return {
    engine: pick.engine,
    why: tied.length > 1
      ? `acabamento empatado (±0,25) com ${tied.slice(1).map(s => s.name).join(', ')}; menor custo por planta utilizável`
      : `maior acabamento médio entre os que aprovaram ≥ o controle (${pick.approved}/${pick.outputs})`,
  }
}

/**
 * Concordância do portão de tinta com o olho humano (só geometria). Para cada
 * limite, quantas saídas que o humano reprovou o portão também reprovaria
 * (sensibilidade) e quantas aprovadas ele deixaria passar (especificidade).
 */
export function inkAgreement(metas: OutputMeta[], labels: Labels, thresholds = [0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8]) {
  const pairs = metas
    .filter(m => m.ok && m.inkScore !== null)
    .map(m => ({ ink: m.inkScore!, l: labels.outputs[blindId(m.key)] }))
    .filter(p => p.l && p.l.geometry !== null)
    .map(p => ({ ink: p.ink, humanFail: p.l!.geometry === 'fail' }))
  const fails = pairs.filter(p => p.humanFail).length
  const oks = pairs.length - fails
  return {
    n: pairs.length,
    humanFails: fails,
    rows: thresholds.map(t => {
      const caught = pairs.filter(p => p.humanFail && p.ink < t).length
      const passed = pairs.filter(p => !p.humanFail && p.ink >= t).length
      return { threshold: t, sensitivity: fails ? caught / fails : null, specificity: oks ? passed / oks : null }
    }),
  }
}

const pct = (x: number | null | undefined) => (x === null || x === undefined ? '—' : `${Math.round(x * 100)}%`)
const usd = (x: number | null | undefined) => (x === null || x === undefined ? '—' : `US$ ${x.toFixed(3)}`)
const sec = (ms: number | null) => (ms === null ? '—' : `${(ms / 1000).toFixed(0)} s`)

export function reportMarkdown(metas: OutputMeta[], labels: Labels, settings: BenchSettings = BENCH_SETTINGS): string {
  const summary = summarize(metas, labels)
  const pick = suggestDefault(summary)
  const agree = inkAgreement(metas, labels)
  const pending = metas.filter(m => m.ok && !isComplete(labels.outputs[blindId(m.key)])).length
  const lines = [
    '# Planta Humanizada 3.0 — teste cego',
    '',
    `Saídas: ${metas.length} (${metas.filter(m => m.ok).length} geradas). Rótulos pendentes: ${pending}.`,
    `Opções iguais para todos: estilo ${settings.style}, nível ${settings.level}, opções ${Object.entries(settings.options).filter(([, v]) => v).map(([k]) => k).join(', ')}.`,
    '',
    '## Resultado por motor',
    '',
    '| motor | aprovadas | IC 95% | geometria ✗ | circulação ✗ | acabamento | p50 | p90 | tentativas | retry | US$/saída | US$/planta utilizável | nodes p/ 80% | nodes/clique | margem/clique |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...summary.map(s => `| ${s.name} | ${s.approved}/${s.outputs} | ${pct(s.approvalCi.lo)}–${pct(s.approvalCi.hi)} | ${s.geometryFails} | ${s.circulationFails} | ${s.finishMean?.toFixed(2) ?? '—'} | ${sec(s.wallP50)} | ${sec(s.wallP90)} | ${s.attemptsMean?.toFixed(2) ?? '—'} | ${pct(s.retryRate)} | ${usd(s.usdPerOutput)} | ${usd(s.usdPerUsable)} | ${s.nodesPerUsableAt80 ?? '—'} | ${s.nodesPerClick} | ${pct(s.marginPerClick)} |`),
    '',
    'Falha de geração conta como reprovada. US$/planta utilizável = todo o gasto do motor (retries, hedge e falhas) ÷ plantas aprovadas. "nodes p/ 80%" é o preço que fecha 80% de margem no Essence anual para cada planta utilizável.',
    '',
    '## Motivos de reprovação',
    '',
    ...summary.map(s => `- ${s.name}: ${Object.entries(s.reasons).map(([k, v]) => `${k} ${v}`).join(', ') || 'nenhum'}`),
    '',
    '## Portão de tinta × olho humano (geometria)',
    '',
    `${agree.n} saídas com score e rótulo; ${agree.humanFails} reprovadas por geometria.`,
    '',
    '| limite | pega reprovadas | deixa passar aprovadas |',
    '| --- | --- | --- |',
    ...agree.rows.map(r => `| ${r.threshold.toFixed(2)} | ${pct(r.sensitivity)} | ${pct(r.specificity)} |`),
    '',
    '## Leitura sugerida',
    '',
    pick.engine ? `**${PLANTA3_ENGINES[pick.engine].name}** — ${pick.why}.` : `Sem sugestão: ${pick.why}.`,
    'Regra: fora quem aprovou menos plantas que o controle; entre os demais, maior acabamento; empate (±0,25) vai para o menor custo por planta utilizável e depois para a menor latência. A escolha do padrão é do dono.',
  ]
  return lines.join('\n') + '\n'
}
