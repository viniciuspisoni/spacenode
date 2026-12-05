// Planta Humanizada 3.0 — preço, leitura, nomes, prompt e proporção.

import { afterEach, describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { PLAN3_ENGINES, plan3Engine, plan3Nodes } from '@/lib/plan3/config'
import { parsePlan3Reading, sanitizePlan3Reading } from '@/lib/plan3/read'
import { labelLineOffsets, layoutPlan3Labels } from '@/lib/plan3/labels'
import { buildPlan3Prompt } from '@/lib/plan3/prompt'
import { fitPlan3Output } from '@/lib/plan3/output'
import type { Plan3Reading, Plan3Room } from '@/lib/plan3/vocab'

describe('preço pela régua do 3.0 (>80% no Essence anual, de 5 em 5)', () => {
  afterEach(() => { delete process.env.PLAN3_ENGINE })

  it('cada candidato fecha a margem com a leitura somada', () => {
    expect(plan3Nodes(PLAN3_ENGINES.antares)).toBe(15)
    expect(plan3Nodes(PLAN3_ENGINES.altair)).toBe(15)
    expect(plan3Nodes(PLAN3_ENGINES.rigel)).toBe(10)
    expect(plan3Nodes(PLAN3_ENGINES.sirius)).toBe(30)
  })

  it('o motor provisório é o Antares, e PLAN3_ENGINE troca sem deploy', () => {
    expect(plan3Engine().id).toBe('antares')
    process.env.PLAN3_ENGINE = 'rigel'
    expect(plan3Engine().id).toBe('rigel')
    expect(plan3Nodes()).toBe(10)
  })

  it('PLAN3_ENGINE inválido é ignorado', () => {
    process.env.PLAN3_ENGINE = 'vega'
    expect(plan3Engine().id).toBe('antares')
  })

  it('nenhum candidato fica abaixo de 80% de margem no preço cobrado', () => {
    const revenuePerNode = 0.02588
    for (const e of Object.values(PLAN3_ENGINES)) {
      const margin = 1 - (e.estUsd + 0.002) / (plan3Nodes(e) * revenuePerNode)
      expect(margin).toBeGreaterThan(0.8)
    }
  })
})

describe('leitura da planta', () => {
  it('converte box_2d 0–1000 em centro e tamanho 0..1, e lê o JSON cercado', () => {
    const raw = '```json\n' + JSON.stringify({
      projectType: 'apartamento',
      hasPrintedLabels: false,
      hasOutdoor: false,
      rooms: [
        { name: 'Sala de Estar', kind: 'social', area: '24,50 m²', box_2d: [100, 200, 500, 600] },
        // cantos trocados: normaliza em vez de descartar
        { name: 'Cozinha', kind: 'cozinha', area: null, box_2d: [500, 600, 100, 200] },
      ],
    }) + '\n```'
    const r = parsePlan3Reading(raw)
    expect(r.rooms).toHaveLength(2)
    expect(r.rooms[0]).toMatchObject({ name: 'Sala de Estar', kind: 'social', area: '24,50 m²' })
    expect(r.rooms[0].cx).toBeCloseTo(0.4)
    expect(r.rooms[0].cy).toBeCloseTo(0.3)
    expect(r.rooms[0].w).toBeCloseTo(0.4)
    expect(r.rooms[0].h).toBeCloseTo(0.4)
    expect(r.rooms[1].cx).toBeCloseTo(0.4)
    expect(r.rooms[1].area).toBeUndefined()
  })

  it('numera nome repetido, troca categoria desconhecida por "outro" e marca área externa', () => {
    const r = parsePlan3Reading(JSON.stringify({
      projectType: 'casa',
      rooms: [
        { name: 'Quarto', kind: 'dormitorio', box_2d: [0, 0, 300, 300] },
        { name: 'Quarto', kind: 'dormitorio', box_2d: [0, 400, 300, 700] },
        { name: 'Varanda', kind: 'externo', box_2d: [800, 0, 1000, 1000] },
        { name: 'Ateliê', kind: 'atelier', box_2d: [400, 400, 600, 600] },
      ],
    }))
    expect(r.rooms.map(x => x.name)).toEqual(['Quarto', 'Quarto 02', 'Varanda', 'Ateliê'])
    expect(r.rooms[3].kind).toBe('outro')
    expect(r.hasOutdoor).toBe(true)
    expect(r.projectType).toBe('casa')
  })

  it('descarta caixa degenerada e tipo desconhecido vira apartamento', () => {
    const r = parsePlan3Reading(JSON.stringify({
      projectType: 'galpão',
      rooms: [{ name: 'Hall', kind: 'circulacao', box_2d: [100, 100, 101, 400] }, { name: '', box_2d: [0, 0, 500, 500] }],
    }))
    expect(r.rooms).toHaveLength(0)
    expect(r.projectType).toBe('apartamento')
  })

  it('JSON inválido lança (a rota segue sem leitura)', () => {
    expect(() => parsePlan3Reading('não é json')).toThrow()
  })

  it('a leitura que volta do navegador é conferida de novo', () => {
    const r = sanitizePlan3Reading({
      projectType: 'casa',
      hasPrintedLabels: true,
      rooms: [
        { name: '  Suíte   Master ', kind: 'dormitorio', cx: 0.3, cy: 0.4, w: 0.2, h: 0.2, area: '15 m²' },
        { name: 'Fora', kind: 'social', cx: 1.4, cy: 0.4, w: 0.2, h: 0.2 },
        { name: 'X'.repeat(80), kind: 'banho', cx: 0.5, cy: 0.5, w: 0.1, h: 0.1 },
        { name: 'Script', kind: 'social', cx: '0.5', cy: 0.5, w: 0.005, h: 0.2 },
      ],
    })!
    expect(r.rooms.map(x => x.name)).toEqual(['Suíte Master', 'X'.repeat(28)])
    expect(r.hasPrintedLabels).toBe(true)
    expect(sanitizePlan3Reading(null)).toBeNull()
    expect(sanitizePlan3Reading('texto')).toBeNull()
  })
})

const room = (over: Partial<Plan3Room>): Plan3Room => ({ name: 'Sala', kind: 'social', cx: 0.5, cy: 0.5, w: 0.3, h: 0.3, ...over })

describe('nomes dos ambientes', () => {
  it('ambiente pequeno demais fica sem nome', () => {
    const labels = layoutPlan3Labels([room({ name: 'Banheiro', w: 0.03, h: 0.03 })], 2048, 1536)
    expect(labels).toHaveLength(0)
  })

  it('nome comprido em ambiente estreito quebra em duas linhas', () => {
    const [l] = layoutPlan3Labels([room({ name: 'Área de Serviço', w: 0.08, h: 0.2 })], 2048, 1536)
    expect(l.lines).toEqual(['Área de', 'Serviço'])
  })

  it('a área entra quando cabe e sai quando não cabe', () => {
    const [grande] = layoutPlan3Labels([room({ area: '24,50 m²' })], 2048, 1536)
    expect(grande.area).toBe('24,50 m²')
    const [baixo] = layoutPlan3Labels([room({ area: '24,50 m²', w: 0.3, h: 0.035 })], 2048, 1536)
    expect(baixo?.area ?? null).toBeNull()
  })

  it('o bloco fica centrado no ambiente', () => {
    const [l] = layoutPlan3Labels([room({ area: '24,50 m²' })], 2048, 1536)
    const off = labelLineOffsets(l)
    expect(off.name[0]).toBeCloseTo(-off.area!)
    expect(l.x).toBeCloseTo(1024)
    expect(l.y).toBeCloseTo(768)
  })
})

const reading: Plan3Reading = {
  projectType: 'apartamento',
  hasPrintedLabels: false,
  hasOutdoor: true,
  rooms: [room({ name: 'Sala', kind: 'social' }), room({ name: 'Varanda', kind: 'externo' }), room({ name: 'Suíte', kind: 'dormitorio' })],
}

describe('prompt', () => {
  it('com nossos nomes, o modelo não escreve e tira o texto da planta', () => {
    const p = buildPlan3Prompt({ style: 'realista', reading, labels: true })
    expect(p).toContain('NO TEXT')
    expect(p).toContain('cleanly removed')
    expect(p).not.toContain('stays exactly as it is')
  })

  it('sem nossos nomes, o texto da planta fica e nada se acrescenta', () => {
    const p = buildPlan3Prompt({ style: 'clean', reading, labels: false })
    expect(p).toContain('do not add any new text')
    expect(p).toContain('stays exactly as it is')
  })

  it('mobilia por ambiente lido, trava o enquadramento e trata a área externa', () => {
    const p = buildPlan3Prompt({ style: 'aquarela', reading, labels: true })
    expect(p).toContain('FURNISH BY ROOM (3 rooms')
    expect(p).toContain('Suíte → bed')
    expect(p).toContain('SAME FRAMING')
    expect(p).toContain('outdoor area')
    expect(p).toContain('WATERCOLOUR')
  })

  it('sem leitura, cai na instrução genérica', () => {
    const p = buildPlan3Prompt({ style: 'realista', reading: null, labels: false })
    expect(p).toContain('add appropriate top-down furniture to every room')
    expect(p).not.toContain('outdoor area')
  })
})

describe('proporção da saída', () => {
  const img = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: '#ddd' } }).png().toBuffer()

  it('até 3% de diferença, estica para a proporção do original', async () => {
    const out = await fitPlan3Output(await img(2048, 1536), { width: 2000, height: 1520 })
    expect(out.aligned).toBe(true)
    expect(out.width).toBe(2048)
    expect(out.height).toBe(Math.round(2048 / (2000 / 1520)))
    expect(out.aspectDelta).toBeGreaterThan(0)
  })

  it('retrato mantém o lado maior na altura', async () => {
    const out = await fitPlan3Output(await img(1536, 2048), { width: 1500, height: 2020 })
    expect(out.aligned).toBe(true)
    expect(out.height).toBe(2048)
  })

  it('acima de 3% a imagem fica como veio e os nomes desligam', async () => {
    const out = await fitPlan3Output(await img(2048, 2048), { width: 2000, height: 1400 })
    expect(out.aligned).toBe(false)
    expect(out.width).toBe(2048)
    expect(out.height).toBe(2048)
  })
})
