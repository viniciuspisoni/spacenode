// Editar 3.0 — lógica pura (sem rede): preço, leitura, roteamento e região.
import { describe, expect, it } from 'vitest'
import { EDIT3_KINDS, EDIT3_KINDS_OFF, EDIT3_MAX_AREAS, edit3Nodes, edit3Options, edit3Shares, edit3SplitsAreas, type Edit3Kind } from '@/lib/edit3/config'
import { kindFor, parseEdit3Reading } from '@/lib/edit3/interpret'
import { applyKindRules, insertBox } from '@/lib/edit3/segment'
import { bboxOf, boxMask, coverage, fitAspect, outputSize, planCrop, recolorInMask, recompose, removalMask, splitAreas } from '@/lib/edit3/region'

describe('tipos desligados (07/12)', () => {
  it('todos os tipos no ar (inserir religado em 07/12)', () => {
    for (const k of ['pintura', 'exposicao', 'movel', 'inserir', 'luz', 'remover', 'piso', 'amostra'] as Edit3Kind[]) {
      expect(EDIT3_KINDS_OFF.has(k)).toBe(false)
    }
  })
})

describe('preço (tabela fechada pelo dono em 02/12)', () => {
  it('cada tipo custa o combinado', () => {
    const want: Record<Edit3Kind, number> = {
      pintura: 0, exposicao: 0, movel: 10, inserir: 10, luz: 10, remover: 10, piso: 10, amostra: 15,
    }
    for (const k of Object.keys(want) as Edit3Kind[]) expect(edit3Nodes(k), k).toBe(want[k])
  })
  it('margem acima de 80% em todos os tipos pagos', () => {
    for (const s of Object.values(EDIT3_KINDS)) {
      if (!s.nodes) continue
      const revenue = s.nodes * 0.02588
      expect(1 - s.estUsd / revenue, s.kind).toBeGreaterThan(0.8)
    }
  })
  it('remover vai no Flash com 2 opções, nunca no Bria (apagava os vizinhos, 07/12)', () => {
    const s = EDIT3_KINDS.remover
    expect([s.engine, s.retryEngine, s.options]).toEqual(['flash', 'flash', 2])
    expect(edit3SplitsAreas('remover', s.engine)).toBe(false)
  })
  it('as partes de cada opção somam o total', () => {
    for (const k of Object.keys(EDIT3_KINDS) as Edit3Kind[]) {
      const shares = edit3Shares(k)
      expect(shares).toHaveLength(EDIT3_KINDS[k].options)
      expect(shares.reduce((a, b) => a + b, 0)).toBe(edit3Nodes(k))
    }
  })
})

describe('leitura do pedido', () => {
  it('valida e normaliza a saída do modelo', () => {
    const r = parseEdit3Reading(JSON.stringify({
      tipo: 'pintura', alvo_en: 'the back wall', alvo_simples_en: 'wall', cor_hex: '#a3b09a',
      caixa: null, escurecer: false, resumo: 'Vou pintar a parede do fundo de verde sálvia.',
    }))
    expect(r).toMatchObject({ tipo: 'pintura', alvoEn: 'the back wall', alvoSimplesEn: 'wall', corHex: '#A3B09A' })
  })
  it('caixa sai em [x0, y0, x1, y1] de 0 a 1', () => {
    const r = parseEdit3Reading(JSON.stringify({ tipo: 'material', alvo_en: 'the rug', caixa: [400, 800, 800, 1000] }))
    expect(r.alvoSimplesEn).toBe('rug')
    expect(r.caixa).toEqual([0.8, 0.4, 1, 0.8])
  })
  it('tipo desconhecido ou ausente lança, em vez de virar material (remover virou móvel, 03/12)', () => {
    expect(() => parseEdit3Reading(JSON.stringify({ tipo: 'xyz' }))).toThrow()
    expect(() => parseEdit3Reading(JSON.stringify({ resumo: 'x' }))).toThrow()
  })
  it('caixa do inserir ganha folga para cima, com a base fixa', () => {
    const [x0, y0, x1, y1] = insertBox([0.6, 0.6, 0.7, 0.66])
    expect(y1).toBeCloseTo(0.66)
    expect(y0).toBeCloseTo(0.54)
    expect(x1 - x0).toBeCloseTo(0.15)
    expect(insertBox([0, 0, 0.1, 0.1])[0]).toBe(0)
  })
  it('objeto embrulhado numa lista é lido', () => {
    expect(parseEdit3Reading(JSON.stringify([{ tipo: 'remover', alvo_en: 'the frames' }])).tipo).toBe('remover')
  })
  it('JSON quebrado lança', () => {
    expect(() => parseEdit3Reading('nada')).toThrow()
  })
})

describe('roteamento', () => {
  const base = { alvoEn: 'x', alvoSimplesEn: 'x', corHex: null, caixa: null, escurecer: false, resumo: '' }
  it('cada leitura vai para o tipo certo', () => {
    expect(kindFor({ ...base, tipo: 'pintura', corHex: '#FFFFFF' }, false)).toBe('pintura')
    expect(kindFor({ ...base, tipo: 'pintura' }, false)).toBe('movel')
    expect(kindFor({ ...base, tipo: 'piso' }, false)).toBe('piso')
    expect(kindFor({ ...base, tipo: 'material' }, false)).toBe('movel')
    expect(kindFor({ ...base, tipo: 'remover' }, false)).toBe('remover')
    expect(kindFor({ ...base, tipo: 'luz' }, false)).toBe('luz')
    expect(kindFor({ ...base, tipo: 'exposicao' }, false)).toBe('exposicao')
  })
  it('com amostra, troca de material ou piso vai para a amostra', () => {
    expect(kindFor({ ...base, tipo: 'piso' }, true)).toBe('amostra')
    expect(kindFor({ ...base, tipo: 'material' }, true)).toBe('amostra')
    expect(kindFor({ ...base, tipo: 'remover' }, true)).toBe('remover')
  })
})

describe('região', () => {
  it('remover vira retângulo com folga que cobre o objeto', () => {
    const W = 200, H = 100
    const m = boxMask([0.4, 0.4, 0.5, 0.6], W, H)
    const r = applyKindRules('remover', m, W, H)
    const b = bboxOf(r, W, H)!
    expect(b.left).toBeLessThan(80)
    expect(b.left + b.width).toBeGreaterThan(100)
    expect(coverage(r)).toBeGreaterThan(coverage(m))
  })
  it('removalMask respeita a borda da imagem', () => {
    const r = removalMask(boxMask([0, 0, 0.1, 0.1], 100, 100), 100, 100, 0.05)
    expect(bboxOf(r, 100, 100)).toEqual({ left: 0, top: 0, width: 15, height: 15 })
  })
  it('recorte com folga, lado mínimo e proporção máxima de 16:9', () => {
    const r = planCrop({ left: 1900, top: 10, width: 100, height: 100 }, 2048, 1152)
    expect([r.width, r.height]).toEqual([512, 512])
    const wide = fitAspect({ left: 0, top: 900, width: 2048, height: 252 }, 16 / 9, 2048, 1152)
    expect(wide.width / wide.height).toBeLessThanOrEqual(16 / 9 + 1e-9)
  })
  it('saída de ~1 MP, múltiplos de 16; teto de 1 MP quando pedido', () => {
    for (const a of [0.5, 1, 1.78]) {
      const s = outputSize(a)
      expect(s.width % 16 + s.height % 16).toBe(0)
      expect(s.width * s.height).toBeGreaterThanOrEqual(1_048_576)
      expect(outputSize(a, true).width * outputSize(a, true).height).toBeLessThanOrEqual(1_048_576)
    }
  })
  it('recompose cola só dentro da máscara, no lugar certo', async () => {
    const sharp = (await import('sharp')).default
    const W = 64, H = 64
    const base = await sharp({ create: { width: W, height: H, channels: 3, background: { r: 128, g: 128, b: 128 } } }).png().toBuffer()
    const mask = boxMask([0.25, 0.25, 0.5, 0.5], W, H)
    const result = await sharp({ create: { width: 32, height: 32, channels: 3, background: { r: 0, g: 0, b: 255 } } }).png().toBuffer()
    const out = await recompose({ base, baseW: W, mask, region: { left: 0, top: 0, width: 64, height: 64 }, result, feather: 1.5 })
    const px = await sharp(out.png).removeAlpha().raw().toBuffer()
    const at = (x: number, y: number) => Array.from(px.subarray((y * W + x) * 3, (y * W + x) * 3 + 3))
    expect(at(24, 24)[2]).toBeGreaterThan(200)
    expect(at(24, 50)).toEqual([128, 128, 128])
    expect(at(50, 24)).toEqual([128, 128, 128])
  })
  it('inserir: aproveita o objeto desenhado ao lado da caixa e mede a mudança', async () => {
    const sharp = (await import('sharp')).default
    const W = 128, H = 128
    const gray = { r: 128, g: 128, b: 128 }
    const base = await sharp({ create: { width: W, height: H, channels: 3, background: gray } }).png().toBuffer()
    const mask = boxMask([0.4, 0.4, 0.6, 0.6], W, H) // 51..76
    const region = { left: 0, top: 0, width: W, height: H }
    // Objeto azul de 60..90: metade fora da caixa.
    const blob = await sharp({ create: { width: 30, height: 30, channels: 3, background: { r: 0, g: 0, b: 255 } } }).png().toBuffer()
    const drawn = await sharp(base).composite([{ input: blob, left: 60, top: 60 }]).png().toBuffer()
    const at = async (png: Buffer, x: number, y: number) => {
      const px = await sharp(png).removeAlpha().raw().toBuffer()
      return Array.from(px.subarray((y * W + x) * 3, (y * W + x) * 3 + 3))
    }
    const plain = await recompose({ base, baseW: W, mask, region, result: drawn, feather: 0, matchColor: false })
    expect((await at(plain.png, 84, 84))[2]).toBe(128) // cortado fora da caixa
    const adopted = await recompose({ base, baseW: W, mask, region, result: drawn, feather: 0, matchColor: false, adoptPx: 20 })
    expect((await at(adopted.png, 84, 84))[2]).toBeGreaterThan(200) // o objeto inteiro entra
    expect(await at(adopted.png, 10, 10)).toEqual([128, 128, 128]) // longe, nada muda
    expect(adopted.changedFrac).toBeGreaterThan(0.3)
    const same = await recompose({ base, baseW: W, mask, region, result: base, feather: 0, matchColor: false, adoptPx: 20 })
    expect(same.changedFrac).toBe(0) // devolveu igual: o motor recusa como falha
  })
  it('recolor pinta só a máscara e mantém o sombreamento', async () => {
    const sharp = (await import('sharp')).default
    const px = Buffer.from([100, 100, 100, 200, 200, 200, 200, 200, 200, 50, 60, 70])
    const base = await sharp(px, { raw: { width: 4, height: 1, channels: 3 } }).png().toBuffer()
    const out = await sharp(await recolorInMask(base, new Uint8Array([255, 255, 255, 0]), '#804020')).raw().toBuffer()
    expect(Array.from(out.subarray(9, 12))).toEqual([50, 60, 70])
    expect(Array.from(out.subarray(3, 6))).toEqual([128, 64, 32])
  })
})

describe('áreas separadas (duas cadeiras, 03/12)', () => {
  const W = 400, H = 200
  const rect = (m: Uint8Array, x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y < y1; y++) m.fill(255, y * W + x0, y * W + x1)
    return m
  }
  it('dois objetos longe um do outro viram duas áreas', () => {
    const m = rect(rect(new Uint8Array(W * H), 20, 60, 70, 160), 320, 60, 370, 160)
    const areas = splitAreas(m, W, H)
    expect(areas).toHaveLength(2)
    expect(areas.map(a => coverage(a)).reduce((x, y) => x + y)).toBeCloseTo(coverage(m), 6)
  })
  it('encosto e cabeceira da mesma cadeira ficam juntos', () => {
    const m = rect(rect(new Uint8Array(W * H), 100, 30, 160, 60), 95, 70, 165, 170)
    expect(splitAreas(m, W, H)).toHaveLength(1)
  })
  it('migalha não vira área própria', () => {
    const m = rect(rect(new Uint8Array(W * H), 100, 40, 200, 160), 390, 5, 392, 7)
    expect(splitAreas(m, W, H)).toHaveLength(1)
  })
  it('acima do teto junta as mais próximas', () => {
    const m = new Uint8Array(W * H)
    for (const x of [10, 90, 170, 250, 330]) rect(m, x, 80, x + 30, 120)
    expect(splitAreas(m, W, H, { maxAreas: EDIT3_MAX_AREAS })).toHaveLength(EDIT3_MAX_AREAS)
  })
  it('só o Móvel com Flash separa; várias áreas = 1 opção pelo mesmo preço', () => {
    expect(edit3SplitsAreas('movel', 'flash')).toBe(true)
    expect(edit3SplitsAreas('piso', 'seedreamArk')).toBe(false)
    expect(edit3SplitsAreas('amostra', 'flux2pro')).toBe(false)
    expect(edit3Options('movel', 2)).toBe(1)
    expect(edit3Shares('movel', 2)).toEqual([EDIT3_KINDS.movel.nodes])
    expect(edit3Shares('movel')).toHaveLength(2)
  })
  it('3 áreas de Flash cabem na margem de 80% dos 10 nodes', () => {
    const usd = EDIT3_MAX_AREAS * 0.0135 + 0.006
    expect(1 - usd / (EDIT3_KINDS.movel.nodes * 0.02588)).toBeGreaterThan(0.8)
  })
})
