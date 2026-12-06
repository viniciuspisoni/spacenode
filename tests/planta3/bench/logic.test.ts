// Teste cego da Planta 3.0 — contas e página cega (sem rede, sem custo).

import { describe, expect, it } from 'vitest'
import { planta3Nodes, PLANTA3_ENGINES } from '@/lib/planta3/config'
import { nodesForUsd } from '@/lib/render3/config'
import { blindId } from '../../bench3/labels-page'
import {
  BENCH_ENGINES, BENCH_PLANS, inkAgreement, isApproved, outputKey, planCost, reportMarkdown, summarize, suggestDefault,
  type Labels, type OutputLabel, type OutputMeta,
} from './logic'
import { buildPlanta3LabelsHtml } from './labels-page'

const label = (g: 'ok' | 'fail', c: 'ok' | 'fail', finish: number | null = null, reasons: string[] = []): OutputLabel => ({
  geometry: g, geometryReasons: g === 'fail' ? reasons : [], circulation: c, circulationReasons: [], finish, note: '',
})

function meta(plan: string, engine: 'vega' | 'nb21' | 'seedream55', over: Partial<OutputMeta> = {}): OutputMeta {
  return {
    key: outputKey(plan, engine), plan, engine, ok: true, status: 200, error: null, wallMs: 60_000, attempts: 1,
    usd: 0.05, usdPresumed: false, inkScore: 0.9, nodesCharged: planta3Nodes(engine), providers: ['fal'],
    width: 2048, height: 1536, ...over,
  }
}

describe('estimativa de custo das 36 saídas', () => {
  it('12 plantas × 3 motores, com e sem retry', () => {
    const p = planCost()
    expect(p.outputs).toBe(36)
    expect(BENCH_PLANS * BENCH_ENGINES.length).toBe(36)
    // 1 tentativa por saída, no fal: 12 × (0,15 + 0,062 + 0,0525)
    expect(p.baseUsd).toBeCloseTo(12 * (0.15 + 0.062 + 0.0525), 6)
    // todas com o retry do portão (o Seedream paga a imagem extra do mapa)
    expect(p.retryUsd).toBeCloseTo(12 * (0.30 + 0.124 + 0.117), 6)
    expect(p.hedgeUsd).toBeGreaterThan(p.retryUsd)
    expect(p.baseUsd).toBeCloseTo(3.174, 3)
    expect(p.retryUsd).toBeCloseTo(6.492, 3)
  })
})

describe('relatório', () => {
  // 4 plantas: o Vega aprova 3, o nb21 aprova 3 com acabamento melhor e mais
  // barato, o Seedream aprova 2.
  const plans = ['p1', 'p2', 'p3', 'p4']
  const metas: OutputMeta[] = plans.flatMap(p => [
    meta(p, 'vega', { usd: 0.15, wallMs: 40_000 }),
    meta(p, 'nb21', { usd: 0.062, wallMs: 50_000, attempts: p === 'p4' ? 2 : 1, inkScore: p === 'p4' ? 0.4 : 0.9 }),
    meta(p, 'seedream55', { usd: 0.0525, wallMs: 90_000, ...(p === 'p3' ? { ok: false, status: 500, error: 'x', usdPresumed: true } : {}) }),
  ])
  const labels: Labels = { version: 1, outputs: {} }
  const set = (p: string, e: string, l: OutputLabel) => { labels.outputs[blindId(outputKey(p, e))] = l }
  for (const p of plans) {
    set(p, 'vega', p === 'p4' ? label('fail', 'ok', null, ['parede']) : label('ok', 'ok', 3))
    set(p, 'nb21', p === 'p4' ? label('fail', 'ok', null, ['porta']) : label('ok', 'ok', 4))
    if (p !== 'p3') set(p, 'seedream55', p === 'p2' ? label('ok', 'fail') : label('ok', 'ok', 5))
  }

  const s = summarize(metas, labels)
  const by = Object.fromEntries(s.map(x => [x.engine, x]))

  it('falha de geração conta como reprovada; circulação reprova', () => {
    expect(by.seedream55.approved).toBe(2)
    expect(by.seedream55.outputs).toBe(4)
    expect(by.seedream55.generated).toBe(3)
    expect(by.seedream55.circulationFails).toBe(1)
    expect(by.vega.geometryFails).toBe(1)
    expect(by.vega.reasons).toEqual({ parede: 1 })
    expect(isApproved(label('ok', 'fail', 5))).toBe(false)
  })

  it('custo por planta utilizável inclui retry e falha, e vira nodes a 80%', () => {
    expect(by.vega.usdPerUsable).toBeCloseTo((0.15 * 4) / 3, 6)
    expect(by.seedream55.usdPerUsable).toBeCloseTo((0.0525 * 4) / 2, 6)
    expect(by.nb21.nodesPerUsableAt80).toBe(nodesForUsd((0.062 * 4) / 3))
    expect(by.nb21.retryRate).toBeCloseTo(0.25, 6)
    expect(by.vega.nodesPerClick).toBe(planta3Nodes('vega'))
  })

  it('acabamento só nas aprovadas; latência por percentil', () => {
    expect(by.vega.finishMean).toBe(3)
    expect(by.nb21.finishMean).toBe(4)
    expect(by.seedream55.finishMean).toBe(5)
    expect(by.vega.wallP50).toBe(40_000)
  })

  it('sugestão: quem aprova menos que o controle sai, mesmo com acabamento maior', () => {
    // Seedream tem o maior acabamento, mas aprovou 2 contra 3 do controle.
    expect(suggestDefault(s)).toMatchObject({ engine: 'nb21' })
  })

  it('empate de acabamento vai para o menor custo por planta utilizável', () => {
    const tie = s.map(x => (x.engine === 'vega' ? { ...x, finishMean: 3.9 } : x))
    expect(suggestDefault(tie).engine).toBe('nb21')
  })

  it('portão de tinta × olho humano', () => {
    const a = inkAgreement(metas, labels)
    const at55 = a.rows.find(r => r.threshold === 0.55)!
    // As duas reprovadas por geometria: vega p4 (ink 0,9) e nb21 p4 (ink 0,4).
    expect(a.humanFails).toBe(2)
    expect(at55.sensitivity).toBe(0.5)
    expect(at55.specificity).toBe(1)
  })

  it('o markdown traz a tabela e a leitura sugerida', () => {
    const md = reportMarkdown(metas, labels)
    expect(md).toContain('| Vega (controle) | 3/4 |')
    expect(md).toContain(`**${PLANTA3_ENGINES.nb21.name}**`)
  })
})

describe('página cega', () => {
  it('não mostra motor, score, latência nem custo; nomes de arquivo são cegos', () => {
    const html = buildPlanta3LabelsHtml([{
      name: 'cliente-x',
      input: 'blind/orig-1.png',
      outputs: BENCH_ENGINES.map(e => ({ key: outputKey('cliente-x', e), png: `blind/${blindId(outputKey('cliente-x', e))}.png` })),
    }])
    for (const e of BENCH_ENGINES) {
      expect(html).not.toContain(e)
      expect(html).not.toContain(PLANTA3_ENGINES[e].name)
    }
    expect(html).not.toMatch(/Vega|Quasar|Antares|Seedream|Nano Banana|ink|US\$|nodes/i)
    expect(html).not.toContain('cliente-x')
    expect(html).toContain('Saída A')
    expect(html).toContain('Saída C')
  })

  it('saída que falhou aparece como reprovada, sem campo de avaliação', () => {
    const html = buildPlanta3LabelsHtml([{ name: 'p', input: 'blind/orig-1.png', outputs: [{ key: outputKey('p', 'vega'), png: null }] }])
    expect(html).toContain('Não gerou imagem — conta como reprovada.')
  })
})
