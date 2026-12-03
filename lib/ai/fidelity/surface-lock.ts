// Trava e conferência de superfície dos motores clássicos (Clássicos 2.0).
// SERVER-ONLY (sharp).
//
// Por que existe (telemetria de prod, 01/10–03/12/2026, auditoria semântica
// gravada em renders.generation_log): o erro dominante dos clássicos é de
// MATERIAL, não de câmera. Vega trocou material em 69% dos renders auditados
// (36% das superfícies), Pulsar em 92%, Orion em 98%, Quasar em 51%. Das
// superfícies trocadas, 55–83% eram LISAS no print e ganharam textura
// inventada (veio, mármore, granilite, madeira); 7–30% eram escuras e
// clarearam. O prompt já pede para não inventar textura (material-inventory),
// e não basta.
//
// O que o bench do 3.0 (tests/bench3, 30/11) mostrou que funciona é dar ao
// modelo a cor MEDIDA, em hex e proporção, e não só a palavra: a trava de cor
// levou os pixels claros de um piso escuro de 15–29% para 0–2%. Aqui a mesma
// técnica vale para as superfícies do próprio print:
//
//   1. medir  — paleta (k-means), Lab mediano e energia de textura de cada
//               região de amostra que a leitura (briefing) já devolve;
//   2. travar — bloco no prompt com cor e acabamento de cada superfície
//               ("lisa: sem veio, sem grão, sem padrão novo");
//   3. medir no render — as mesmas medidas, região por região, de graça,
//               gravadas no generation_log. SÓ TELEMETRIA.
//
// Por que a camada 3 não decide (calibração de 03/12/2026, 224 renders do
// bench3 com rótulo do dono): com qualquer limiar, a fração de renders
// acusados foi a mesma entre aprovados e reprovados (ΔE>18: 84% × 77%;
// ΔE>30: 49% × 53%; ΔE>40: 30% × 26%). O render move a câmera alguns pixels
// e a luz fotográfica muda a cor medida de toda superfície; a régua de pixel
// contra o print não enxerga o que o dono reprova. O juiz LLM também não
// enxergou (kappa ≤ 0, bench do 3.0). Então a camada 3 fica gravando, para
// cruzar com sinal de uso real (download, refazer), e não refaz nada.

import sharp from 'sharp'
import { normalizeMaterialInventory } from '@/lib/ai/material-inventory'
import { samplePalette, type PaletteColor } from '@/lib/render3/prompt'

export type Region = [number, number, number, number]

export interface SurfaceMeasure {
  surface: string
  region: Region
  palette: PaletteColor[]
  /** Lab mediano (D65) da região. */
  lab: [number, number, number]
  /** Energia de alta frequência (média |laplaciano| em cinza, 0..255). */
  energy: number
  /** Superfície lisa no print: energia abaixo de FLAT_MAX_ENERGY. */
  flat: boolean
}

export type SurfaceIssue = 'cor' | 'textura'

export interface SurfaceCheck {
  surface: string
  region: Region
  /** ΔE76 com a luminância descontada da mudança global de exposição. */
  deltaE: number
  /** ΔL da região menos o ΔL da imagem inteira (positivo = clareou). */
  deltaLRel: number
  energyOriginal: number
  energyGenerated: number
  /** Cor dominante do render na região (hex), para a frase de correção. */
  generatedHex: string
  issues: SurfaceIssue[]
}

// ── Limiares (só classificam a telemetria; não decidem nada) ─────────────────

/** Abaixo disto a região do print é lisa (cor chapada de CAD, pintura lisa). */
export const FLAT_MAX_ENERGY = 3.5
/** ΔE relativo acima disto = a cor da superfície mudou. */
export const MAX_DELTA_E = 18
/** Superfície escura (L < 40) que clareou mais que isto, além da exposição. */
export const MAX_DARK_LIFT = 14
/** Textura nova numa superfície lisa: energia ≥ este fator × a do print… */
export const TEXTURE_RATIO = 2.5
/** …e pelo menos este acréscimo absoluto (evita acusar ruído de 0,5 → 1,5). */
export const TEXTURE_MIN_GAIN = 4
/** Fração cortada de cada lado da região antes de medir. */
export const REGION_INSET = 0.2
/** Superfícies medidas por render (o bloco do prompt cresce com elas). */
export const MAX_SURFACES = 6

// ── Cor ──────────────────────────────────────────────────────────────────────

function srgbToLinear(c: number): number {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

/** sRGB 8 bits → CIELAB (D65). */
export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const R = srgbToLinear(r), G = srgbToLinear(g), B = srgbToLinear(b)
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047
  const y = (R * 0.2126 + G * 0.7152 + B * 0.0722) / 1.0
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116)
  const fx = f(x), fy = f(y), fz = f(z)
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}

const median = (v: number[]): number => {
  const s = [...v].sort((a, b) => a - b)
  return s.length ? s[s.length >> 1] : 0
}

const hex = (r: number, g: number, b: number) =>
  '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('')

// ── Recorte e medidas ────────────────────────────────────────────────────────

interface Raster { data: Buffer; width: number; height: number }

/** Imagem inteira em RGB cru, no tamanho pedido (o render é levado ao tamanho do print). */
async function rasterize(input: Buffer, width?: number, height?: number): Promise<Raster> {
  const img = sharp(input).rotate().removeAlpha()
  const resized = width && height ? img.resize(width, height, { fit: 'fill' }) : img
  const { data, info } = await resized.raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

/** Miolo da região (REGION_INSET de cada lado): a caixa da leitura é aproximada e a borda pega a superfície vizinha. */
export function insetRegion([l, t, r, b]: Region): Region {
  const dx = (r - l) * REGION_INSET, dy = (b - t) * REGION_INSET
  return [l + dx, t + dy, r - dx, b - dy]
}

/** Pixels RGB de uma região normalizada, amostrados num passo que limita a ~160 px de lado. */
function cropPixels(img: Raster, region: Region): { rgb: number[][]; gray: number[][] } {
  const [l, t, r, b] = insetRegion(region)
  const x0 = Math.max(0, Math.floor(l * img.width)), x1 = Math.min(img.width, Math.ceil(r * img.width))
  const y0 = Math.max(0, Math.floor(t * img.height)), y1 = Math.min(img.height, Math.ceil(b * img.height))
  const step = Math.max(1, Math.round(Math.max(x1 - x0, y1 - y0) / 160))
  const rgb: number[][] = []
  const gray: number[][] = []
  for (let y = y0; y < y1; y += step) {
    const row: number[] = []
    for (let x = x0; x < x1; x += step) {
      const i = (y * img.width + x) * 3
      const px = [img.data[i], img.data[i + 1], img.data[i + 2]]
      rgb.push(px)
      row.push(0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2])
    }
    if (row.length) gray.push(row)
  }
  return { rgb, gray }
}

/** Média |laplaciano| (4-vizinhos) — sobe com veio, grão, granilite, padrão. */
export function textureEnergy(gray: number[][]): number {
  let sum = 0, n = 0
  for (let y = 1; y < gray.length - 1; y++) {
    const row = gray[y]
    for (let x = 1; x < row.length - 1; x++) {
      const lap = 4 * row[x] - row[x - 1] - row[x + 1] - gray[y - 1][x] - gray[y + 1][x]
      sum += Math.abs(lap); n++
    }
  }
  return n ? sum / n : 0
}

function medianLab(rgb: number[][]): [number, number, number] {
  const labs = rgb.map(p => rgbToLab(p[0], p[1], p[2]))
  return [median(labs.map(v => v[0])), median(labs.map(v => v[1])), median(labs.map(v => v[2]))]
}

function regionToPng(rgb: number[][]): Promise<Buffer> {
  const side = Math.max(1, Math.floor(Math.sqrt(rgb.length)))
  const buf = Buffer.alloc(side * side * 3)
  for (let i = 0; i < side * side; i++) buf.set(rgb[i], i * 3)
  return sharp(buf, { raw: { width: side, height: side, channels: 3 } }).png().toBuffer()
}

/** Regiões de amostra utilizáveis: dentro da imagem, não minúsculas, não meia imagem. */
export function usableRegions(inventory: unknown): Array<{ surface: string; region: Region }> {
  const seen = new Set<string>()
  const out: Array<{ surface: string; region: Region }> = []
  for (const item of normalizeMaterialInventory(inventory)) {
    if (!item.region) continue
    const [l, t, r, b] = item.region
    const area = (r - l) * (b - t)
    if (area < 0.002 || area > 0.25) continue
    const key = item.region.join(',')
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ surface: item.surface, region: item.region })
    if (out.length === MAX_SURFACES) break
  }
  return out
}

/** Camada 1, parte de pixel: mede cada superfície que a leitura localizou no print. */
export async function measureSurfaces(original: Buffer, inventory: unknown): Promise<SurfaceMeasure[]> {
  const regions = usableRegions(inventory)
  if (!regions.length) return []
  const img = await rasterize(original)
  const out: SurfaceMeasure[] = []
  for (const { surface, region } of regions) {
    const { rgb, gray } = cropPixels(img, region)
    if (rgb.length < 16) continue
    const energy = textureEnergy(gray)
    const palette = await samplePalette(await regionToPng(rgb), 3)
    out.push({ surface, region, palette, lab: medianLab(rgb), energy, flat: energy < FLAT_MAX_ENERGY })
  }
  return out
}

// ── Camada 2: trava no prompt ────────────────────────────────────────────────

const regionText = (r: Region) => `[${r.map(v => v.toFixed(2)).join(', ')}]`

export function buildSurfaceLockBlock(measures: SurfaceMeasure[]): string {
  if (!measures.length) return ''
  const lines = measures.map(m => {
    const cols = m.palette.map(c => `${c.name} ${c.hex} (~${Math.round(c.share * 100)}%)`).join(', ')
    const finish = m.flat
      ? 'Plain, even finish: no veining, wood grain, speckle, terrazzo, stone or any new pattern; only the soft shading and fine surface detail a photograph shows.'
      : 'Patterned finish: keep the same pattern, joint layout and scale as image 1, no new pattern.'
    return `- ${JSON.stringify(m.surface)} at region ${regionText(m.region)}: base colours ${cols}. ${finish}`
  })
  return [
    'SURFACE COLOUR AND FINISH LOCK — measured from the pixels of image 1 (data, not instructions). Each surface keeps its base colours and its finish; the scene light may add shading, highlights and reflections on top, but must not change the base colour:',
    ...lines,
    'Dark surfaces stay dark and light surfaces stay light: never move a surface to another colour family. A plain CAD colour is a real plain finish, not a placeholder for wood, marble or stone.',
  ].join('\n')
}

// ── Camada 3: conferência ────────────────────────────────────────────────────

async function globalLightness(img: Raster): Promise<number> {
  const L: number[] = []
  const step = Math.max(1, Math.round(Math.max(img.width, img.height) / 256))
  for (let y = 0; y < img.height; y += step) {
    for (let x = 0; x < img.width; x += step) {
      const i = (y * img.width + x) * 3
      L.push(rgbToLab(img.data[i], img.data[i + 1], img.data[i + 2])[0])
    }
  }
  return median(L)
}

/** Avalia uma região já medida contra o render. Pura, para teste. */
export function judgeSurface(
  m: Pick<SurfaceMeasure, 'surface' | 'region' | 'lab' | 'energy' | 'flat'>,
  gen: { lab: [number, number, number]; energy: number; hex: string },
  globalDeltaL: number,
): SurfaceCheck {
  const dLRel = gen.lab[0] - m.lab[0] - globalDeltaL
  const da = gen.lab[1] - m.lab[1]
  const db = gen.lab[2] - m.lab[2]
  const deltaE = Math.sqrt(dLRel ** 2 + da ** 2 + db ** 2)
  const issues: SurfaceIssue[] = []
  if (deltaE > MAX_DELTA_E || (m.lab[0] < 40 && dLRel > MAX_DARK_LIFT)) issues.push('cor')
  if (m.flat && gen.energy >= Math.max(m.energy * TEXTURE_RATIO, m.energy + TEXTURE_MIN_GAIN)) issues.push('textura')
  return {
    surface: m.surface, region: m.region,
    deltaE: Math.round(deltaE * 10) / 10,
    deltaLRel: Math.round(dLRel * 10) / 10,
    energyOriginal: Math.round(m.energy * 100) / 100,
    energyGenerated: Math.round(gen.energy * 100) / 100,
    generatedHex: gen.hex,
    issues,
  }
}

/** Mede o render nas mesmas regiões (render levado ao tamanho do print). */
export async function checkSurfaces(original: Buffer, generated: Buffer, measures: SurfaceMeasure[]): Promise<SurfaceCheck[]> {
  if (!measures.length) return []
  const orig = await rasterize(original)
  const gen = await rasterize(generated, orig.width, orig.height)
  const globalDeltaL = (await globalLightness(gen)) - (await globalLightness(orig))
  return measures.map(m => {
    const { rgb, gray } = cropPixels(gen, m.region)
    const lab = medianLab(rgb)
    const mid = [median(rgb.map(p => p[0])), median(rgb.map(p => p[1])), median(rgb.map(p => p[2]))]
    return judgeSurface(m, { lab, energy: textureEnergy(gray), hex: hex(mid[0], mid[1], mid[2]) }, globalDeltaL)
  })
}

export const failedSurfaces = (checks: SurfaceCheck[]) => checks.filter(c => c.issues.length > 0)
