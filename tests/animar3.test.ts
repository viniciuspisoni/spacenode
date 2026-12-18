// Animar 3.0 — lógica pura (sem rede, sem custo).

import { afterEach, describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { RENDER3_USD_PER_NODE_CAP, RENDER3_USD_REVENUE_PER_NODE } from '@/lib/render3/config'
import {
  ANIMAR3_ENGINES, animar3EngineViews, animar3Nodes, animar3Unsupported, animar3Usd, isAnimar35Engine, isAnimar3EngineId,
} from '@/lib/animar3/engines'
import { H3_SHORT, H3_TAKES, h3ShortPoses } from '@/lib/animar3/camera'
import { animar35FlagOn, animar3FlagOn, canUseAnimar3 } from '@/lib/animar3/access'
import { buildTransitionDirection } from '@/lib/animar3/brief'
import { frameSize, prepareEndFrame } from '@/lib/animar3/frames'
import { effectiveEngine } from '@/app/app/animar-3/useAnimar3'
import { cameraMotionDisplayLabel, videoTypeDisplayLabel } from '@/lib/history/generation-detail'
import { ANIMAR3_ENGINE_NAMES, ANIMAR3_TYPE_LABELS, animar3EngineOfProduct, animar3ProductId } from '@/lib/animar3/names'
import { sanitizeRenderListRow } from '@/lib/history/redact'
import { renderCardLabels } from '@/lib/history/card-labels'
import { KB_ENTRIES } from '@/lib/nodi/knowledge/entries'
import type { RenderItem } from '@/lib/history/list-types'
import type { ImageReading } from '@/lib/video/direction/reading'

const margin = (usd: number, nodes: number) => 1 - usd / (nodes * RENDER3_USD_REVENUE_PER_NODE)

describe('preço', () => {
  it('tabela de nodes pela régua de 80%', () => {
    expect(animar3Nodes('polaris', '5')).toBe(85)
    expect(animar3Nodes('polaris', '10')).toBe(160)
    expect(animar3Nodes('capella', '5')).toBe(235)
    expect(animar3Nodes('capella', '10')).toBe(460)
  })

  it('cada preço fecha a margem e é o mínimo de 5 em 5', () => {
    for (const engine of ['polaris', 'capella'] as const) {
      for (const duration of ['5', '10'] as const) {
        const nodes = animar3Nodes(engine, duration)
        const usd = animar3Usd(engine, duration)
        expect(nodes % 5).toBe(0)
        expect(margin(usd, nodes)).toBeGreaterThanOrEqual(0.8)
        expect(usd / (nodes - 5)).toBeGreaterThan(RENDER3_USD_PER_NODE_CAP)
      }
    }
  })

  it('a tela recebe nodes, mas não endpoint nem custo', () => {
    const views = animar3EngineViews()
    expect(views.map(v => v.id)).toEqual(['polaris', 'capella'])
    for (const v of views) {
      expect(v).not.toHaveProperty('endpoint')
      expect(v).not.toHaveProperty('usdPerSecond')
      expect(JSON.stringify(v)).not.toMatch(/minimax|kling|fal\.ai|\/v4\//i)
      expect(v.nodes['5']).toBe(animar3Nodes(v.id, '5'))
    }
  })
})

describe('o que cada motor faz', () => {
  it('Polaris não faz câmera fixa nem termina em outra imagem', () => {
    expect(animar3Unsupported('polaris', { take: 'fixa', withEnd: false })).toMatch(/congela/)
    expect(animar3Unsupported('polaris', { take: 'aproximar', withEnd: true })).toMatch(/outra imagem/)
    for (const take of H3_TAKES) expect(animar3Unsupported('polaris', { take, withEnd: false })).toBeNull()
  })

  it('Capella faz tudo', () => {
    for (const take of ANIMAR3_ENGINES.capella.takes) {
      expect(animar3Unsupported('capella', { take, withEnd: false })).toBeNull()
    }
    expect(animar3Unsupported('capella', { take: 'aproximar', withEnd: true })).toBeNull()
  })

  it('o pedido que o escolhido não faz vai para o outro', () => {
    const views = animar3EngineViews()
    expect(effectiveEngine(views, 'polaris', 'deslizar', false).id).toBe('polaris')
    expect(effectiveEngine(views, 'polaris', 'fixa', false).id).toBe('capella')
    expect(effectiveEngine(views, 'polaris', 'aproximar', true).id).toBe('capella')
    expect(effectiveEngine(views, 'capella', 'deslizar', false).id).toBe('capella')
  })

  it('ids válidos', () => {
    expect(isAnimar3EngineId('polaris')).toBe(true)
    expect(isAnimar3EngineId('kling')).toBe(false)
    expect(isAnimar3EngineId('toString')).toBe(false)
  })
})

describe('câmera curta do H3', () => {
  it('25 poses, a primeira é a identidade e o caminho é curto', () => {
    const poses = h3ShortPoses('aproximar')!
    const c2w = poses.camera_poses.c2w
    expect(poses.camera_poses.convention).toBe('opencv')
    expect(poses.camera_poses_scale).toBe(1)
    expect(c2w).toHaveLength(H3_SHORT.frames)
    expect(c2w[0]).toEqual([[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]])
    // aproximar = anda 0,2 para a frente (+Z), sem andar de lado
    expect(c2w.at(-1)![2][3]).toBeCloseTo(H3_SHORT.dolly)
    expect(c2w.at(-1)![0][3]).toBe(0)
  })

  it('afastar volta, deslizar vai para a direita, revelar gira para dentro', () => {
    expect(h3ShortPoses('afastar')!.camera_poses.c2w.at(-1)![2][3]).toBeCloseTo(-H3_SHORT.dolly)
    const slide = h3ShortPoses('deslizar')!.camera_poses.c2w.at(-1)!
    expect(slide[0][3]).toBeCloseTo(H3_SHORT.truck)
    expect(slide[0][2]).toBe(0)
    const arc = h3ShortPoses('revelar')!.camera_poses.c2w.at(-1)!
    expect(arc[0][3]).toBeCloseTo(H3_SHORT.arcTruck)
    // olhar (3ª coluna da rotação) com X negativo = virou para a esquerda
    expect(arc[0][2]).toBeCloseTo(-Math.sin((H3_SHORT.arcYawDeg * Math.PI) / 180))
  })

  it('anda devagar no início e no fim', () => {
    const z = h3ShortPoses('aproximar')!.camera_poses.c2w.map(m => m[2][3])
    const steps = z.slice(1).map((v, i) => v - z[i])
    expect(steps[0]).toBeLessThan(steps[12])
    expect(steps.at(-1)!).toBeLessThan(steps[12])
    expect(steps.every(d => d >= 0)).toBe(true)
  })

  it('câmera fixa não tem caminho; o Polaris recusa montar o pedido', () => {
    expect(h3ShortPoses('fixa')).toBeNull()
    expect(() => ANIMAR3_ENGINES.polaris.buildInput({ imageUrl: 'x', prompt: 'p', duration: '5', take: 'fixa' })).toThrow()
  })
})

describe('entrada dos motores', () => {
  it('Polaris manda 768P, sem reescrita de prompt, com as poses', () => {
    const input = ANIMAR3_ENGINES.polaris.buildInput({ imageUrl: 'u', prompt: 'p', duration: '10', take: 'deslizar' })
    expect(input).toMatchObject({ image_url: 'u', prompt: 'p', duration: 10, resolution: '768P', prompt_expansion_mode: 'disabled' })
    expect(input).toHaveProperty('camera_poses.c2w')
    expect(input).not.toHaveProperty('free_camera_preset')
  })

  it('Capella manda o quadro final só quando há', () => {
    const plain = ANIMAR3_ENGINES.capella.buildInput({ imageUrl: 'u', prompt: 'p', duration: '5', take: 'aproximar' })
    expect(plain).toMatchObject({ start_image_url: 'u', duration: 5, resolution: '1080p' })
    expect(plain).not.toHaveProperty('end_image_url')
    const withEnd = ANIMAR3_ENGINES.capella.buildInput({ imageUrl: 'u', endImageUrl: 'f', prompt: 'p', duration: '5', take: 'transicao' })
    expect(withEnd).toMatchObject({ end_image_url: 'f' })
  })
})

describe('transição', () => {
  const reading: ImageReading = {
    space: 'exterior', subject: 'a one-story house with wood pergolas', summary: '', label: 'Fachada',
    ambient: ['vegetation'], anchors: ['wood pergola slats'], recommended: ['revelar'], reason: '',
    isTechnical: false, source: 'ai',
  }
  it('câmera parada, do primeiro ao último quadro, com âncoras e nota', () => {
    const brief = buildTransitionDirection({ reading, note: 'o dia vira noite' })
    expect(brief).toMatch(/locked off/)
    expect(brief).toMatch(/first supplied image/)
    expect(brief).toMatch(/last supplied image/)
    expect(brief).toContain('wood pergola slats')
    expect(brief).toContain('Client note: o dia vira noite.')
  })
  it('sem leitura, segue com o texto genérico', () => {
    expect(buildTransitionDirection({ reading: null })).toMatch(/^Architectural visualization shot\./)
  })
})

describe('quadro final', () => {
  it('sai com as medidas exatas do inicial, mesmo de outra proporção', async () => {
    const end = await sharp({ create: { width: 1200, height: 1200, channels: 3, background: '#203040' } }).jpeg().toBuffer()
    const out = await prepareEndFrame(end, '16:9', { width: 1600, height: 900 })
    expect(await frameSize(out)).toEqual({ width: 1600, height: 900 })
  })
})

describe('Histórico', () => {
  it('mostra o motor e o movimento dos vídeos do 3.0', () => {
    for (const id of ['polaris', 'capella'] as const) {
      expect(videoTypeDisplayLabel(`animar3-${id}`)).toBe(ANIMAR3_ENGINES[id].name)
    }
    expect(Object.keys(ANIMAR3_TYPE_LABELS)).toHaveLength(Object.keys(ANIMAR3_ENGINES).length)
    expect(cameraMotionDisplayLabel('aproximar')).toBe('Aproximar')
    expect(cameraMotionDisplayLabel('transicao')).toBe('Termina em outra imagem')
    expect(cameraMotionDisplayLabel('inexistente')).toBeNull()
  })

  const videoRow = (style: string): RenderItem & Record<string, unknown> => ({
    id: 'r1', input_url: 'i', output_url: 'o', ambient: 'video', style, lighting: '5s',
    status: 'completed', cost_credits: 85, nodes_charged: 85, created_at: '2026-12-07T00:00:00Z',
  })

  it('o cartão diz "Animar 3.0" e o nome do motor, sem endpoint', () => {
    for (const id of ['polaris', 'capella'] as const) {
      const row = sanitizeRenderListRow(videoRow(animar3ProductId(id)))
      expect(row.style).toBe(ANIMAR3_ENGINE_NAMES[id])
      const labels = renderCardLabels(row)
      expect(labels.engine).toBe('Animar 3.0')
      expect(labels.sub).toBe(`Vídeo 5s · ${ANIMAR3_ENGINE_NAMES[id]}`)
    }
    // os vídeos do smoke de 06/12 gravaram o endpoint do H3
    expect(sanitizeRenderListRow(videoRow('minimax/h3-max/camera-controls')).style).toBe('Polaris 3.0')
  })
})

describe('Animar 3.5', () => {
  const NEW = ['deneb35', 'capella35'] as const

  it('tabela de nodes pela régua de 80%, fechando a margem', () => {
    expect(animar3Nodes('deneb35', '5')).toBe(145)
    expect(animar3Nodes('deneb35', '10')).toBe(280)
    expect(animar3Nodes('capella35', '5')).toBe(195)
    expect(animar3Nodes('capella35', '10')).toBe(385)
    for (const engine of NEW) {
      for (const duration of ['5', '10'] as const) {
        const nodes = animar3Nodes(engine, duration)
        expect(margin(animar3Usd(engine, duration), nodes)).toBeGreaterThanOrEqual(0.8)
      }
    }
  })

  it('só aparece na tela com a chave do 3.5, depois dos motores do 3.0', () => {
    expect(animar3EngineViews().map(v => v.id)).toEqual(['polaris', 'capella'])
    expect(animar3EngineViews(false).map(v => v.id)).toEqual(['polaris', 'capella'])
    const views = animar3EngineViews(true)
    expect(views.map(v => v.id)).toEqual(['polaris', 'capella', 'deneb35', 'capella35'])
    for (const v of views) expect(JSON.stringify(v)).not.toMatch(/pixverse|kling|minimax|preview/i)
    expect(isAnimar35Engine('capella35')).toBe(true)
    expect(isAnimar35Engine('capella')).toBe(false)
  })

  it('a chave do 3.5 exige a do 3.0', () => {
    const before = { a: process.env.ANIMAR3_ENABLED, b: process.env.ANIMAR35_ENABLED }
    try {
      process.env.ANIMAR35_ENABLED = '1'
      delete process.env.ANIMAR3_ENABLED
      expect(animar35FlagOn()).toBe(false)
      process.env.ANIMAR3_ENABLED = '1'
      expect(animar35FlagOn()).toBe(true)
      delete process.env.ANIMAR35_ENABLED
      expect(animar35FlagOn()).toBe(false)
    } finally {
      for (const [k, v] of [['ANIMAR3_ENABLED', before.a], ['ANIMAR35_ENABLED', before.b]] as const) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v
      }
    }
  })

  it('Deneb não termina em outra imagem nem faz câmera fixa; Capella 3.5 faz tudo', () => {
    expect(animar3Unsupported('deneb35', { take: 'aproximar', withEnd: true })).toMatch(/outra imagem/)
    expect(animar3Unsupported('deneb35', { take: 'fixa', withEnd: false })).not.toBeNull()
    expect(animar3Unsupported('deneb35', { take: 'deslizar', withEnd: false })).toBeNull()
    expect(animar3Unsupported('capella35', { take: 'fixa', withEnd: false })).toBeNull()
    expect(animar3Unsupported('capella35', { take: 'aproximar', withEnd: true })).toBeNull()
  })

  it('pedidos: 1080p, sem áudio no Deneb, quadro final só na Capella 3.5', () => {
    const deneb = ANIMAR3_ENGINES.deneb35.buildInput({ imageUrl: 'u', endImageUrl: 'f', prompt: 'p', duration: '10', take: 'deslizar' })
    expect(deneb).toEqual({ image_url: 'u', prompt: 'p', duration: 10, resolution: '1080p', generate_audio_switch: false })
    const plain = ANIMAR3_ENGINES.capella35.buildInput({ imageUrl: 'u', prompt: 'p', duration: '5', take: 'aproximar' })
    expect(plain).toEqual({ start_image_url: 'u', prompt: 'p', duration: 5, resolution: '1080p' })
    const withEnd = ANIMAR3_ENGINES.capella35.buildInput({ imageUrl: 'u', endImageUrl: 'f', prompt: 'p', duration: '5', take: 'transicao' })
    expect(withEnd.end_image_url).toBe('f')
  })

  it('o vídeo volta ao motor certo e o cartão diz "Animar 3.5"', () => {
    for (const id of NEW) {
      expect(animar3EngineOfProduct(animar3ProductId(id))).toBe(id)
      expect(videoTypeDisplayLabel(animar3ProductId(id))).toBe(ANIMAR3_ENGINE_NAMES[id])
      const row = sanitizeRenderListRow({
        id: 'r1', input_url: 'i', output_url: 'o', ambient: 'video', style: animar3ProductId(id), lighting: '5s',
        status: 'completed', cost_credits: 145, nodes_charged: 145, created_at: '2026-12-18T00:00:00Z',
      } as RenderItem & Record<string, unknown>)
      expect(row.style).toBe(ANIMAR3_ENGINE_NAMES[id])
      expect(renderCardLabels(row).engine).toBe('Animar 3.5')
    }
    expect(animar3EngineOfProduct('animar3-polaris')).toBe('polaris')
    expect(animar3EngineOfProduct('animar3-toString')).toBeNull()
    expect(animar3EngineOfProduct('kling/v4/image-to-video')).toBeNull()
  })
})

describe('nomes', () => {
  it('os motores usam os nomes batizados, e o id de produto é animar3-<motor>', () => {
    expect(ANIMAR3_ENGINE_NAMES).toEqual({
      polaris: 'Polaris 3.0', capella: 'Capella 3.0', deneb35: 'Deneb 3.5', capella35: 'Capella 3.5',
    })
    for (const id of ['polaris', 'capella'] as const) {
      expect(ANIMAR3_ENGINES[id].name).toBe(ANIMAR3_ENGINE_NAMES[id])
      expect(ANIMAR3_TYPE_LABELS[animar3ProductId(id)]).toBe(ANIMAR3_ENGINE_NAMES[id])
    }
  })
})

describe('ajuda do Nodi', () => {
  const prev = process.env.ANIMAR3_ENABLED
  afterEach(() => { process.env.ANIMAR3_ENABLED = prev })
  const text = (id: string) => KB_ENTRIES.find(e => e.id === id)!.build().text

  it('com a chave, preço e motores do 3.0, sem citar o provedor', () => {
    process.env.ANIMAR3_ENABLED = '1'
    const price = text('custo-video')
    for (const id of ['polaris', 'capella'] as const) {
      expect(price).toContain(`${ANIMAR3_ENGINE_NAMES[id]} (${ANIMAR3_ENGINES[id].resolution}): 5 s = ${animar3Nodes(id, '5')} nodes · 10 s = ${animar3Nodes(id, '10')} nodes`)
    }
    expect(text('video-modelos')).toContain('Polaris 3.0 é o padrão')
    expect(text('video-modelos')).toContain('faz aproximar, afastar, deslizar, revelar e detalhe')
    expect(text('animar-o-que')).toContain('(aproximar, afastar, deslizar, revelar, detalhe ou câmera fixa)')
    expect(text('animar-limites')).toContain('Polaris 3.0 em 768p, Capella 3.0 em 1080p')
    for (const id of ['custo-video', 'video-modelos', 'animar-o-que', 'animar-limites']) {
      expect(text(id)).not.toMatch(/kling|minimax|veo|seedance|cinem[aá]tico|r[aá]pido/i)
    }
  })

  it('sem a chave, a ajuda segue a do clássico', () => {
    delete process.env.ANIMAR3_ENABLED
    expect(text('custo-video')).not.toContain('Polaris')
    expect(text('video-modelos')).not.toContain('Polaris')
  })
})

describe('acesso', () => {
  const prev = process.env.ANIMAR3_ENABLED
  afterEach(() => { process.env.ANIMAR3_ENABLED = prev })

  it('desligado por padrão', async () => {
    delete process.env.ANIMAR3_ENABLED
    expect(animar3FlagOn()).toBe(false)
    expect(await canUseAnimar3({} as never, { id: 'u1', email: 'a@b.c' })).toBe(false)
  })

  it('ligado, abre a todo usuário logado, sem consultar o perfil', async () => {
    process.env.ANIMAR3_ENABLED = '1'
    const admin = { from: () => { throw new Error('não deve consultar o perfil') } }
    expect(await canUseAnimar3(admin as never, { id: 'u1', email: 'cliente@exemplo.com' })).toBe(true)
    expect(await canUseAnimar3(admin as never, null)).toBe(false)
    expect(await canUseAnimar3(admin as never, { id: '' })).toBe(false)
  })
})
