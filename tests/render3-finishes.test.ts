// Trava de cor escura do Quasar 3.5: parede e forro da mesma tinta cinza-escura
// voltavam com a parede branca (23/12/2026). A medição é em sharp, sem IA.
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { flatFinishes } from '@/lib/render3/finishes'
import { buildRender3Prompt, finishLock, type Render3PromptInput } from '@/lib/render3/prompt'
import { RENDER3_ENGINES } from '@/lib/render3/config'

const W = 900, H = 900
type Box = [color: string, left: number, top: number, width: number, height: number]
/** Print chapado: fundo branco e retângulos de cor sólida. */
const print = (...boxes: Box[]) => sharp({ create: { width: W, height: H, channels: 3, background: '#ffffff' } })
  .composite(boxes.map(([background, left, top, width, height]) => ({ input: { create: { width, height, channels: 3 as const, background } }, left, top })))
  .png().toBuffer()

const GREY = '#5f5d59', FLOOR = '#4b4b4b', BROWN = '#6e4e43'
const ceiling = (c: string): Box => [c, 0, 0, W, 200]
const leftWall = (c: string): Box => [c, 0, 200, 200, 400]
const floor = (c: string): Box => [c, 0, 700, W, 200]

describe('flatFinishes', () => {
  it('acha a tinta que cobre o forro e desce pela parede, com o piso escuro', async () => {
    const found = await flatFinishes(await print(ceiling(GREY), leftWall(GREY), floor(FLOOR)))
    expect(found.map(f => f.hex)).toEqual([GREY, FLOOR])
    expect(found[0]).toMatchObject({ name: 'dark grey' })
    expect(found[0].where).toEqual(['upper left', 'top centre', 'upper right', 'left side'])
    expect(found[1].where).toEqual(['lower left', 'bottom centre', 'lower right'])
  })

  it('só o forro escuro, ou só o piso, não aciona', async () => {
    expect(await flatFinishes(await print(ceiling(GREY)))).toEqual([])
    expect(await flatFinishes(await print(ceiling(GREY), floor(FLOOR)))).toEqual([])
    expect(await flatFinishes(await print(floor(FLOOR)))).toEqual([])
  })

  it('marrom e cinza-claro ficam de fora: o marrom citado virava veio de madeira', async () => {
    expect(await flatFinishes(await print(ceiling(BROWN), leftWall(BROWN)))).toEqual([])
    expect(await flatFinishes(await print(ceiling('#c4c4c4'), leftWall('#c4c4c4')))).toEqual([])
    const mixed = await flatFinishes(await print(ceiling(GREY), leftWall(GREY), floor(BROWN)))
    expect(mixed.map(f => f.hex)).toEqual([GREY])
  })

  it('imagem com textura não aciona', async () => {
    const noise = await sharp({ create: { width: W, height: H, channels: 3, background: '#000000', noise: { type: 'gaussian', mean: 95, sigma: 40 } } }).png().toBuffer()
    expect(await flatFinishes(noise)).toEqual([])
  })
})

describe('trava no prompt', () => {
  const finishes = [{ hex: GREY, name: 'dark grey', share: 0.22, where: ['upper left', 'left side'] }]
  const build = (over: Partial<Render3PromptInput> = {}) => buildRender3Prompt({
    projectType: 'interior', light: 'original', fixtures: 'preserve', variant: 'base', samples: [], profile: 'pulsar', ...over,
  })

  it('diz a cor e onde ela está, e tira a frase que lia área chapada como sombra', () => {
    const p = build({ finishes })
    expect(p).toMatch(/^SOURCE FINISHES/)
    expect(p).toContain('dark grey #5f5d59, about 22% of the frame (upper left, left side)')
    expect(p).toContain('no wall was repainted white')
    expect(p).not.toContain('Translate schematic shading')
    expect(build()).toContain('Translate schematic shading into photographic light where needed')
  })

  it('sem cor escura medida, o prompt é o de sempre', () => {
    expect(finishLock([])).toBeNull()
    expect(build({ finishes: [] })).toBe(build())
  })

  it('fora do que foi medido, a trava não entra', () => {
    const samples = [{ surface: 'the floor', palette: [] }]
    for (const over of [{ projectType: 'exterior' }, { light: 'noite' }, { light: 'dia' }, { samples }] as Partial<Render3PromptInput>[]) {
      expect(build({ ...over, finishes })).toBe(build(over))
    }
  })

  it('com luminárias "Acesas", a trava não pede que elas fiquem apagadas', () => {
    expect(build({ finishes })).toContain('a light fixture that is off in image #1 stays off')
    const on = build({ finishes, fixtures: 'on' })
    expect(on).toMatch(/^PRIORITY — ARTIFICIAL LIGHTS ON/)
    expect(on).toContain('SOURCE FINISHES')
    expect(on).not.toMatch(/stays off|was switched on/)
  })

  it('só o Quasar 3.5 mede as cores', () => {
    expect(Object.values(RENDER3_ENGINES).filter(e => e.locksDarkFinishes).map(e => e.id)).toEqual(['quasar35'])
  })
})
