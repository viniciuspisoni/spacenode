import { afterEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import {
  measureSurfaces, checkSurfaces, failedSurfaces, buildSurfaceLockBlock,
  usableRegions, rgbToLab, judgeSurface, insetRegion,
} from '@/lib/ai/fidelity/surface-lock'
import { classicV2Active, classicV2Engines, classicV2Gate, classicV2Scope } from '@/lib/ai/fidelity/classic-v2'

// Cena sintética 200×200: metade de cima = parede lisa cinza-clara, metade de
// baixo = piso liso verde-escuro. As regiões imitam o material_inventory da
// leitura (amostra interna de cada superfície).
const W = 200, H = 200
const WALL: [number, number, number, number] = [0.1, 0.1, 0.9, 0.4]
const FLOOR: [number, number, number, number] = [0.1, 0.6, 0.9, 0.9]
const inventory = [
  { surface: 'parede', appearance: 'cinza claro liso', pattern: '', certainty: 'visible', region: WALL },
  { surface: 'piso', appearance: 'verde escuro liso', pattern: '', certainty: 'visible', region: FLOOR },
]

type Px = (x: number, y: number) => [number, number, number]
async function scene(px: Px): Promise<Buffer> {
  const buf = Buffer.alloc(W * H * 3)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) buf.set(px(x, y), (y * W + x) * 3)
  return sharp(buf, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()
}
const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)))
const base: Px = (_x, y) => (y < H / 2 ? [200, 200, 196] : [40, 62, 48])

describe('medida das superfícies (camada 1, pixel)', () => {
  it('mede cor e acabamento liso de cada região', async () => {
    const m = await measureSurfaces(await scene(base), inventory)
    expect(m).toHaveLength(2)
    expect(m.every(s => s.flat)).toBe(true)
    expect(m[0].palette[0].hex).toBe('#c8c8c4')
    expect(m[1].lab[0]).toBeLessThan(30) // piso escuro
  })

  it('reconhece superfície com padrão como não lisa', async () => {
    const checker: Px = (x, y) => (y >= H / 2 && (Math.floor(x / 3) + Math.floor(y / 3)) % 2 ? [90, 110, 95] : base(x, y))
    const m = await measureSurfaces(await scene(checker), inventory)
    expect(m[0].flat).toBe(true)
    expect(m[1].flat).toBe(false)
  })

  it('descarta região minúscula, meia imagem ou repetida', () => {
    const r = usableRegions([
      { surface: 'a', appearance: 'x', certainty: 'visible', region: [0, 0, 0.03, 0.03] },
      { surface: 'b', appearance: 'x', certainty: 'visible', region: [0, 0, 1, 0.6] },
      { surface: 'c', appearance: 'x', certainty: 'visible', region: WALL },
      { surface: 'd', appearance: 'x', certainty: 'ambiguous', region: WALL },
    ])
    expect(r.map(x => x.surface)).toEqual(['c'])
  })

  it('mede só o miolo da região (a borda pega a superfície vizinha)', () => {
    const [l, t, r, b] = insetRegion([0.1, 0.6, 0.9, 0.9])
    expect(l).toBeCloseTo(0.26); expect(t).toBeCloseTo(0.66)
    expect(r).toBeCloseTo(0.74); expect(b).toBeCloseTo(0.84)
  })
})

describe('trava no prompt (camada 2)', () => {
  it('leva hex e acabamento de cada superfície', async () => {
    const m = await measureSurfaces(await scene(base), inventory)
    const block = buildSurfaceLockBlock(m)
    expect(block).toContain('#c8c8c4')
    expect(block).toContain('"piso"')
    expect(block).toMatch(/Plain, even finish: no veining/)
    expect(buildSurfaceLockBlock([])).toBe('')
  })
})

describe('conferência por superfície (camada 3)', () => {
  it('render igual ao print passa', async () => {
    const img = await scene(base)
    const m = await measureSurfaces(img, inventory)
    expect(failedSurfaces(await checkSurfaces(img, img, m))).toHaveLength(0)
  })

  it('render em outro tamanho é levado ao tamanho do print antes de medir', async () => {
    const img = await scene(base)
    const big = await sharp(img).resize(400, 400).png().toBuffer()
    const m = await measureSurfaces(img, inventory)
    expect(failedSurfaces(await checkSurfaces(img, big, m))).toHaveLength(0)
  })

  it('mudança só de exposição (imagem inteira mais clara) não é acusada', async () => {
    const img = await scene(base)
    const brighter = await scene((x, y) => base(x, y).map(v => clamp(v * 1.18 + 6)) as [number, number, number])
    const m = await measureSurfaces(img, inventory)
    expect(failedSurfaces(await checkSurfaces(img, brighter, m))).toHaveLength(0)
  })

  it('piso escuro que clareou é acusado como cor', async () => {
    const img = await scene(base)
    const lighter = await scene((x, y) => (y < H / 2 ? base(x, y) : [196, 184, 160]))
    const m = await measureSurfaces(img, inventory)
    const failed = failedSurfaces(await checkSurfaces(img, lighter, m))
    expect(failed.map(f => f.surface)).toEqual(['piso'])
    expect(failed[0].issues).toContain('cor')
  })

  it('textura inventada em superfície lisa é acusada como textura', async () => {
    const img = await scene(base)
    // "Veio": listras finas de ±25 no piso, mesma cor média.
    const veined = await scene((x, y) => (y < H / 2 ? base(x, y) : base(x, y).map(v => clamp(v + ((x + y) % 4 < 2 ? 25 : -25))) as [number, number, number]))
    const m = await measureSurfaces(img, inventory)
    const failed = failedSurfaces(await checkSurfaces(img, veined, m))
    expect(failed.map(f => f.surface)).toEqual(['piso'])
    expect(failed[0].issues).toEqual(['textura'])
  })

  it('escurecer superfície escura um pouco além da exposição não reprova', () => {
    const m = { surface: 'x', region: FLOOR, lab: [30, -10, 5] as [number, number, number], energy: 1, flat: true }
    expect(judgeSurface(m, { lab: [26, -9, 5], energy: 1.2, hex: '#000000' }, 0).issues).toEqual([])
  })
})

describe('rgbToLab', () => {
  it('branco, preto e cinza médio', () => {
    expect(rgbToLab(255, 255, 255)[0]).toBeCloseTo(100, 0)
    expect(rgbToLab(0, 0, 0)[0]).toBeCloseTo(0, 0)
    expect(Math.abs(rgbToLab(119, 119, 119)[1])).toBeLessThan(0.5)
  })
})

describe('chaves do Clássicos 2.0', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('desligado sem env', async () => {
    vi.stubEnv('CLASSIC_V2_ENGINES', '')
    expect(classicV2Engines().size).toBe(0)
    expect(await classicV2Active('vega', async () => true)).toBe(false)
  })

  it('lista de motores, escopo da equipe por padrão e conferência em sombra', async () => {
    vi.stubEnv('CLASSIC_V2_ENGINES', 'vega, pulsar, xyz')
    vi.stubEnv('CLASSIC_V2_SCOPE', '')
    vi.stubEnv('CLASSIC_V2_GATE', '')
    expect([...classicV2Engines()]).toEqual(['vega', 'pulsar'])
    expect(classicV2Scope()).toBe('staff')
    expect(classicV2Gate()).toBe('shadow')
    expect(await classicV2Active('vega', async () => false)).toBe(false)
    expect(await classicV2Active('vega', async () => true)).toBe(true)
    expect(await classicV2Active('quasar', async () => true)).toBe(false)
  })

  it('all + escopo aberto não consulta a equipe', async () => {
    vi.stubEnv('CLASSIC_V2_ENGINES', 'all')
    vi.stubEnv('CLASSIC_V2_SCOPE', 'all')
    const staff = vi.fn(async () => false)
    expect(await classicV2Active('orion', staff)).toBe(true)
    expect(staff).not.toHaveBeenCalled()
  })

  it('a medida no render só liga ou desliga; "enforce" não existe mais', () => {
    vi.stubEnv('CLASSIC_V2_GATE', 'off')
    expect(classicV2Gate()).toBe('off')
    vi.stubEnv('CLASSIC_V2_GATE', 'enforce')
    expect(classicV2Gate()).toBe('shadow')
  })
})
