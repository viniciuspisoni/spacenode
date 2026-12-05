// Parte pura do bench da Planta 3.0: custo planejado, resumo e relatório.

import { describe, expect, it } from 'vitest'
import { blindId, type Labels } from '../bench3/labels-page'
import { outKey, planBench, reportMarkdown, summarize, type OutMeta } from './summary'

const meta = (over: Partial<OutMeta>): OutMeta => ({
  key: 'p1--antares--realista--1', case: 'p1', engine: 'antares', style: 'realista', rep: 1, labels: true,
  ok: true, error: null, ms: 40_000, usd: 0.0525, width: 2048, height: 1408, aligned: true, aspectDelta: 0.01,
  ink: { score: 0.9, lineRecall: 0.9, worstRegionRecall: 0.7 },
  ...over,
})

describe('bench da Planta 3.0', () => {
  it('o plano soma leitura e motores', () => {
    const p = planBench({ cases: 10, unread: 10, engines: ['antares', 'sirius'], styles: ['realista'], repeat: 1 })
    expect(p.lines.map(l => l.id)).toEqual(['leitura (Gemini)', 'antares', 'sirius'])
    expect(p.totalUsd).toBeCloseTo(10 * 0.002 + 10 * 0.0525 + 10 * 0.15)
  })

  it('leitura já feita não entra de novo no plano', () => {
    const p = planBench({ cases: 4, unread: 0, engines: ['rigel'], styles: ['realista', 'clean'], repeat: 2 })
    expect(p.lines).toHaveLength(1)
    expect(p.lines[0].calls).toBe(16)
  })

  it('resume por motor × estilo e o aceite humano manda na ordem', () => {
    const a1 = meta({})
    const a2 = meta({ key: outKey('p2', 'antares', 'realista', 1), case: 'p2', ink: { score: 0.8, lineRecall: 0.8, worstRegionRecall: 0.5 } })
    const r1 = meta({ key: outKey('p1', 'rigel', 'realista', 1), engine: 'rigel', ink: { score: 0.95, lineRecall: 0.95, worstRegionRecall: 0.9 } })
    const r2 = meta({ key: outKey('p2', 'rigel', 'realista', 1), case: 'p2', engine: 'rigel', ok: false, error: 'timeout', ink: null })
    const labels: Labels = {
      version: 1,
      renders: {
        [blindId(a1.key)]: { accept: true, reasons: [], note: '' },
        [blindId(a2.key)]: { accept: true, reasons: [], note: '' },
        [blindId(r1.key)]: { accept: false, reasons: ['texto_inventado'], note: '' },
      },
      reads: {},
    }
    const rows = summarize([a1, a2, r1, r2], labels)
    expect(rows.map(r => r.engine)).toEqual(['antares', 'rigel'])
    expect(rows[0]).toMatchObject({ n: 2, ok: 2, labeled: 2, accepted: 2, nodes: 15 })
    expect(rows[0].inkMean).toBeCloseTo(0.85)
    expect(rows[0].inkMin).toBeCloseTo(0.8)
    expect(rows[1]).toMatchObject({ n: 2, ok: 1, labeled: 1, accepted: 0, nodes: 10, reasons: { texto_inventado: 1 } })

    // sem rótulos, o traço preservado desempata
    expect(summarize([a1, a2, r1, r2], null).map(r => r.engine)).toEqual(['rigel', 'antares'])
  })

  it('o relatório mostra o nome comercial e avisa quando falta rótulo', () => {
    const md = reportMarkdown(summarize([meta({})], null), { cases: 1, labeled: false })
    expect(md).toContain('Antares 3.0')
    expect(md).toContain('Sem rótulos humanos ainda')
    expect(md).toContain('90% / 90%')
  })
})
