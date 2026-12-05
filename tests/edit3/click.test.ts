// Editar 3.0 — "clique para ajustar" (bench de 04/12). Sem rede: o fal é
// simulado e as máscaras são PNGs gerados aqui mesmo.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const subscribe = vi.fn()
vi.mock('@fal-ai/client', () => ({ fal: { config: vi.fn(), subscribe: (...a: unknown[]) => subscribe(...a) } }))

import { boxMask, coverage, maskPng } from '@/lib/edit3/region'
import { Edit3SelectionEmpty, hitNear, keepClicked, parseEdit3Clicks, selectByClick } from '@/lib/edit3/segment'

const W = 200, H = 100
// Duas plantas: uma à esquerda, outra à direita (o caso e17 do bench).
const LEFT: [number, number, number, number] = [0.05, 0.2, 0.25, 0.9]
const RIGHT: [number, number, number, number] = [0.7, 0.2, 0.9, 0.9]

describe('cliques vindos da tela', () => {
  it('aceita pares dentro da imagem e joga fora o resto', () => {
    expect(parseEdit3Clicks([[0.1, 0.2], [1, 0], [1.2, 0.5], [-0.1, 0.5], ['a', 1], [0.5], [NaN, 0.1], null]))
      .toEqual([[0.1, 0.2], [1, 0]])
  })
  it('no máximo 8 cliques', () => {
    expect(parseEdit3Clicks(Array.from({ length: 20 }, () => [0.5, 0.5]))).toHaveLength(8)
  })
  it('qualquer coisa que não é lista vira nenhum clique', () => {
    expect(parseEdit3Clicks(undefined)).toEqual([])
    expect(parseEdit3Clicks('0.5,0.5')).toEqual([])
  })
})

describe('qual máscara o clique escolhe', () => {
  const left = boxMask(LEFT, W, H)
  const right = boxMask(RIGHT, W, H)

  it('o clique perto da borda ainda conta (folga em px)', () => {
    // A planta da esquerda vai de x=10 a x=50; clicar em x=53 com folga de 3 px pega.
    expect(hitNear(left, W, H, 52, 50, 3)).toBe(true)
    expect(hitNear(left, W, H, 60, 50, 3)).toBe(false)
  })
  it('fica só com a planta clicada', () => {
    const kept = keepClicked([left, right], [[0.15, 0.5]], W, H)
    expect(kept).toEqual([left])
  })
  it('dois cliques, dois objetos', () => {
    expect(keepClicked([left, right], [[0.15, 0.5], [0.8, 0.5]], W, H)).toHaveLength(2)
  })
  it('clique fora de tudo devolve todas (a tela mostra antes de cobrar)', () => {
    expect(keepClicked([left, right], [[0.5, 0.05]], W, H)).toHaveLength(2)
  })
})

describe('selectByClick', () => {
  const pngs = new Map<string, Buffer>()

  beforeEach(async () => {
    process.env.FAL_KEY = 'teste'
    subscribe.mockReset()
    pngs.set('https://m/left.png', await maskPng(boxMask(LEFT, W, H), W, H))
    pngs.set('https://m/right.png', await maskPng(boxMask(RIGHT, W, H), W, H))
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const buf = pngs.get(url)
      return buf ? new Response(new Uint8Array(buf)) : new Response('', { status: 404 })
    }))
  })
  afterEach(() => { vi.unstubAllGlobals() })

  const bothPlants = { data: { masks: [{ url: 'https://m/left.png' }, { url: 'https://m/right.png' }], scores: [0.9, 0.8] } }

  it('manda o alvo e um ponto em px por clique, e devolve só o clicado', async () => {
    subscribe.mockResolvedValueOnce(bothPlants)
    const sel = await selectByClick('https://img', 'the large plant', 'plant', [[0.15, 0.5]], W, H)
    expect(sel.via).toBe('clique')
    expect(sel.calls).toBe(1)
    const [endpoint, { input }] = subscribe.mock.calls[0] as [string, { input: Record<string, unknown> }]
    expect(endpoint).toBe('fal-ai/sam-3/image')
    expect(input.prompt).toBe('the large plant')
    expect(input.point_prompts).toEqual([{ x: 30, y: 50, label: 1, object_id: 1 }])
    // Só a planta da esquerda: ~0,2 × 0,7 da imagem.
    expect(coverage(sel.mask)).toBeCloseTo(0.14, 2)
    expect(sel.mask[50 * W + 160]).toBe(0)
  })

  it('sem nada no alvo, tenta o substantivo simples e depois só o ponto', async () => {
    subscribe
      .mockResolvedValueOnce({ data: { masks: [], scores: [] } })
      .mockResolvedValueOnce({ data: { masks: [], scores: [] } })
      .mockResolvedValueOnce({ data: { masks: [{ url: 'https://m/right.png' }], scores: [0.5] } })
    const sel = await selectByClick('https://img', 'the large plant', 'plant', [[0.8, 0.5]], W, H)
    expect(subscribe.mock.calls.map(c => (c[1] as { input: { prompt: string } }).input.prompt))
      .toEqual(['the large plant', 'plant', ''])
    expect(sel.calls).toBe(3)
    expect(sel.mask[50 * W + 160]).toBe(255)
  })

  it('sem alvo (pedido sem objeto), vai direto só com o ponto', async () => {
    subscribe.mockResolvedValueOnce(bothPlants)
    await selectByClick('https://img', '', '', [[0.15, 0.5]], W, H)
    expect(subscribe).toHaveBeenCalledTimes(1)
    expect((subscribe.mock.calls[0][1] as { input: { prompt: string } }).input.prompt).toBe('')
  })

  it('nada em nenhuma tentativa: Edit3SelectionEmpty (a tela pede o pincel)', async () => {
    subscribe.mockResolvedValue({ data: { masks: [], scores: [] } })
    await expect(selectByClick('https://img', 'the rug', 'rug', [[0.5, 0.5]], W, H)).rejects.toBeInstanceOf(Edit3SelectionEmpty)
  })

  it('sem clique nem chama o SAM', async () => {
    await expect(selectByClick('https://img', 'the rug', 'rug', [], W, H)).rejects.toBeInstanceOf(Edit3SelectionEmpty)
    expect(subscribe).not.toHaveBeenCalled()
  })
})
