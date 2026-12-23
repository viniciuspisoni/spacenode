// Cinza-escuro e preto chapados do print, medidos em sharp (sem IA, sem custo,
// ~50 ms).
//
// Num print de SketchUp sem sombra, parede e forro da mesma tinta saem com o
// MESMO pixel e às vezes sem a linha entre os dois. O Quasar 3.5 lia a parede
// como sombra do forro e a devolvia branca (3 de 3 numa escada, 23/12/2026).
// Pedir "mantenha as cores" de forma genérica não resolveu; dizer QUAL cor e
// ONDE ela está deixou a parede escura em 4 de 4 (ver finishLock em ./prompt).
//
// Só neutros escuros, de propósito: com os marrons na lista, a gaveta de MDF
// liso ganhou veio de madeira em 2 de 2 (sem a lista, 0 de 3).
//
// SERVER-ONLY (sharp).

import sharp from 'sharp'
import { colorName, type FlatFinish } from './prompt'

const SIDE = 240
/** Distância RGB para dois pixels contarem como a mesma tinta. */
const SAME = 14
/** Fração mínima da imagem: abaixo disso é objeto, não superfície. */
const MIN_SHARE = 0.03
/** Fração mínima da célula para a cor "estar" naquela região. */
const MIN_CELL = 0.12
const MAX_FINISHES = 4
/** Luminosidade (HSL) máxima: daí para cima não é parede escura. */
const DARK_L = 0.5

const CELLS = [
  'upper left', 'top centre', 'upper right',
  'left side', 'centre', 'right side',
  'lower left', 'bottom centre', 'lower right',
]
/** Linhas de cima e do meio da grade: forro e parede, respectivamente. */
const TOP_ROW = new Set(CELLS.slice(0, 3))
const MIDDLE_ROW = new Set(CELLS.slice(3, 6))

/**
 * Superfícies de cinza-escuro ou preto chapado, da maior à menor, quando uma
 * mesma tinta cobre o alto do quadro E desce por uma parede: é o caso em que a
 * parede volta branca. Fora dele a lista sai vazia e o prompt fica como está:
 * só forro escuro, só piso ou móvel escuro, e print com textura ou sombra
 * contínua, em que a cor se espalha e nenhuma passa do mínimo.
 */
export async function flatFinishes(input: Buffer): Promise<FlatFinish[]> {
  // 'nearest' não mistura a linha preta das arestas com a tinta ao lado.
  const { data, info } = await sharp(input)
    .resize({ width: SIDE, height: SIDE, fit: 'inside', kernel: 'nearest' })
    .removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  const total = info.width * info.height
  const cellOf = (i: number) =>
    Math.min(2, Math.floor((Math.floor(i / info.width) * 3) / info.height)) * 3 +
    Math.min(2, Math.floor(((i % info.width) * 3) / info.width))
  const cellSize = new Array<number>(9).fill(0)
  for (let i = 0; i < total; i++) cellSize[cellOf(i)]++

  // Histograma por cor exata: a tinta chapada concentra milhares de pixels num
  // valor só; textura e sombra se espalham.
  const count = new Map<number, number>()
  for (let i = 0; i < total; i++) {
    const key = (data[i * 3] << 16) | (data[i * 3 + 1] << 8) | data[i * 3 + 2]
    count.set(key, (count.get(key) ?? 0) + 1)
  }
  const seeds = [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 24).map(([k]) => [(k >> 16) & 255, (k >> 8) & 255, k & 255])

  const taken = new Uint8Array(total)
  const out: FlatFinish[] = []
  for (const [r, g, b] of seeds) {
    const cells = new Array<number>(9).fill(0)
    const hits: number[] = []
    for (let i = 0; i < total; i++) {
      if (taken[i]) continue
      const dr = data[i * 3] - r, dg = data[i * 3 + 1] - g, db = data[i * 3 + 2] - b
      if (dr * dr + dg * dg + db * db > SAME * SAME) continue
      hits.push(i)
      cells[cellOf(i)]++
    }
    const share = hits.length / total
    if (share < MIN_SHARE) continue
    for (const i of hits) taken[i] = 1
    const name = colorName(r, g, b)
    const dark = (Math.max(r, g, b) + Math.min(r, g, b)) / 510 < DARK_L
    if (!dark || !name.endsWith(' grey')) continue
    const where = CELLS.filter((_, c) => cells[c] / cellSize[c] >= MIN_CELL)
    if (!where.length) continue
    out.push({ hex: '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join(''), name, share, where })
  }
  if (!out.some(f => f.where.some(w => TOP_ROW.has(w)) && f.where.some(w => MIDDLE_ROW.has(w)))) return []
  return out.sort((a, b) => b.share - a.share).slice(0, MAX_FINISHES)
}
