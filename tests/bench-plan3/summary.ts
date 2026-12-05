// Bench da Planta Humanizada 3.0 — parte pura (sem rede): custo planejado,
// resumo por motor × estilo e o relatório em markdown. Testada na suíte normal
// (logic.test.ts); o runner pago mora em plan3-bench.test.ts.

import { PLAN3_ENGINES, PLAN3_READ_USD, plan3Nodes, type Plan3EngineId } from '@/lib/plan3/config'
import type { Plan3Style } from '@/lib/plan3/vocab'
import { wilson } from '../bench3/economics'
import { blindId, type Labels } from '../bench3/labels-page'

/** Motivos de recusa da página cega, na língua do arquiteto. */
export const PLAN3_REASONS = [
  'parede_ou_porta_mudou',
  'enquadramento_mudou',
  'texto_inventado',
  'texto_da_planta_ficou',
  'mobilia_no_lugar_errado',
  'escala_errada',
  'estilo_ou_cor',
  'artefato',
] as const

export interface PlanLine { id: string; calls: number; unitUsd: number; usd: number }

export function planBench(p: { cases: number; unread: number; engines: Plan3EngineId[]; styles: Plan3Style[]; repeat: number }) {
  const lines: PlanLine[] = []
  if (p.unread > 0) lines.push({ id: 'leitura (Gemini)', calls: p.unread, unitUsd: PLAN3_READ_USD, usd: p.unread * PLAN3_READ_USD })
  for (const id of p.engines) {
    const calls = p.cases * p.styles.length * p.repeat
    const unit = PLAN3_ENGINES[id].estUsd
    lines.push({ id, calls, unitUsd: unit, usd: calls * unit })
  }
  return { lines, totalUsd: lines.reduce((s, l) => s + l.usd, 0) }
}

export interface OutMeta {
  key: string
  case: string
  engine: Plan3EngineId
  style: Plan3Style
  rep: number
  labels: boolean
  ok: boolean
  error: string | null
  ms: number
  usd: number
  width: number | null
  height: number | null
  aligned: boolean | null
  aspectDelta: number | null
  ink: { score: number; lineRecall: number; worstRegionRecall: number } | null
}

export const outKey = (c: string, engine: string, style: string, rep: number) => `${c}--${engine}--${style}--${rep}`

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}

export interface SummaryRow {
  engine: Plan3EngineId
  style: Plan3Style
  n: number
  ok: number
  inkMean: number | null
  inkMin: number | null
  worstRegionMean: number | null
  alignedPct: number | null
  msMedian: number | null
  usdPerImage: number
  nodes: number
  labeled: number
  accepted: number
  accept: { p: number; lo: number; hi: number } | null
  reasons: Record<string, number>
}

export function summarize(metas: OutMeta[], labels: Labels | null): SummaryRow[] {
  const groups = new Map<string, OutMeta[]>()
  for (const m of metas) {
    const g = `${m.engine}|${m.style}`
    groups.set(g, [...(groups.get(g) ?? []), m])
  }
  const rows: SummaryRow[] = []
  for (const [g, ms] of groups) {
    const [engine, style] = g.split('|') as [Plan3EngineId, Plan3Style]
    const ok = ms.filter(m => m.ok)
    const inks = ok.map(m => m.ink?.lineRecall).filter((x): x is number => typeof x === 'number')
    const worst = ok.map(m => m.ink?.worstRegionRecall).filter((x): x is number => typeof x === 'number')
    const aligned = ok.filter(m => m.aligned !== null)
    let labeled = 0, accepted = 0
    const reasons: Record<string, number> = {}
    for (const m of ok) {
      const l = labels?.renders[blindId(m.key)]
      if (!l) continue
      labeled++
      if (l.accept) accepted++
      for (const r of l.reasons) reasons[r] = (reasons[r] ?? 0) + 1
    }
    rows.push({
      engine, style,
      n: ms.length,
      ok: ok.length,
      inkMean: mean(inks),
      inkMin: inks.length ? Math.min(...inks) : null,
      worstRegionMean: mean(worst),
      alignedPct: aligned.length ? aligned.filter(m => m.aligned).length / aligned.length : null,
      msMedian: median(ok.map(m => m.ms)),
      usdPerImage: PLAN3_ENGINES[engine].estUsd,
      nodes: plan3Nodes(PLAN3_ENGINES[engine]),
      labeled, accepted,
      accept: labeled ? wilson(accepted, labeled) : null,
      reasons,
    })
  }
  // Aceite humano manda; sem rótulos, o traço preservado desempata.
  return rows.sort((a, b) => (b.accept?.p ?? -1) - (a.accept?.p ?? -1) || (b.inkMean ?? -1) - (a.inkMean ?? -1))
}

const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`)

export function reportMarkdown(rows: SummaryRow[], opts: { cases: number; labeled: boolean }): string {
  const L: string[] = ['# Bench da Planta Humanizada 3.0', '', `Plantas: ${opts.cases}. Gerado em ${new Date().toISOString().slice(0, 16).replace('T', ' ')}.`, '']
  if (!opts.labeled) L.push('> Sem rótulos humanos ainda: abra data/sheet.html, rotule às cegas e exporte para data/labels.json. Até lá, só o traço (ink) ordena.', '')
  L.push('| Motor | Estilo | OK | Traço preservado (média / pior) | Pior região | Alinhado | Tempo (mediana) | US$/img | Nodes | Aceite (IC 95%) | Recusas |')
  L.push('|---|---|---|---|---|---|---|---|---|---|---|')
  for (const r of rows) {
    const acc = r.accept ? `${pct(r.accept.p)} (${pct(r.accept.lo)}–${pct(r.accept.hi)}) · ${r.accepted}/${r.labeled}` : '—'
    const rec = Object.entries(r.reasons).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`).join(', ') || '—'
    L.push(`| ${PLAN3_ENGINES[r.engine].name} | ${r.style} | ${r.ok}/${r.n} | ${pct(r.inkMean)} / ${pct(r.inkMin)} | ${pct(r.worstRegionMean)} | ${pct(r.alignedPct)} | ${r.msMedian === null ? '—' : `${(r.msMedian / 1000).toFixed(0)} s`} | ${r.usdPerImage.toFixed(3)} | ${r.nodes} | ${acc} | ${rec} |`)
  }
  L.push('', 'Traço preservado = fração das linhas da planta que sobrevivem na saída (±2 px). Pior região = média do pior decil da grade 16×16. Alinhado = saída dentro de 3% da proporção (os nomes desenhados batem com os ambientes).')
  return L.join('\n') + '\n'
}
