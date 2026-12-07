// Editar 3.0 — região, recorte e recomposição. SERVER-ONLY (sharp).
//
// Portado do bench (tests/bench3/editar/region.ts), onde cada regra foi medida:
//   • o recorte vai a ~1 MP (é o que deixa os motores por token baratos);
//   • só a máscara volta para o render, com borda suave;
//   • cor e exposição do resultado são casadas com o render na parte do
//     recorte FORA da máscara (desligado em pintura: a luz rebatida muda de verdade);
//   • remover usa um retângulo com folga — o contorno do objeto deixa de fora a
//     sombra e as pontas finas, e o motor reconstrói um "fantasma" a partir delas;
//   • peça fina (rodapé) engrossa, senão o motor ignora a faixa.

import sharp from 'sharp'
import { dilate, erode } from '@/lib/edit-v2/mask-morphology'

export interface Region { left: number; top: number; width: number; height: number }
export interface Size { width: number; height: number }

/** Caixa envolvente da máscara (pixels > 127). null = vazia. */
export function bboxOf(mask: Uint8Array, w: number, h: number): Region | null {
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 0; x < w; x++) {
      if (mask[row + x] > 127) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  }
  return x1 < 0 ? null : { left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }
}

/** Recorte = caixa + 25% de folga, lado mínimo de 512 px, sem sair da imagem. */
export function planCrop(box: Region, w: number, h: number, minSide = 512, pad = 0.25): Region {
  const grow = (start: number, size: number, limit: number) => {
    const want = Math.min(limit, Math.max(minSide, Math.round(size * (1 + 2 * pad))))
    let s = Math.round(start + size / 2 - want / 2)
    s = Math.max(0, Math.min(limit - want, s))
    return { s, size: want }
  }
  const hz = grow(box.left, box.width, w)
  const vt = grow(box.top, box.height, h)
  return { left: hz.s, top: vt.s, width: hz.size, height: vt.size }
}

/** Alarga o lado curto até a proporção caber em `maxAspect` (o MAI recusa > ~16:9). */
export function fitAspect(r: Region, maxAspect: number, w: number, h: number): Region {
  const out = { ...r }
  if (out.width / out.height > maxAspect) {
    const want = Math.min(h, Math.ceil(out.width / maxAspect))
    out.top = Math.max(0, Math.min(h - want, Math.round(r.top + r.height / 2 - want / 2)))
    out.height = want
  } else if (out.height / out.width > maxAspect) {
    const want = Math.min(w, Math.ceil(out.height / maxAspect))
    out.left = Math.max(0, Math.min(w - want, Math.round(r.left + r.width / 2 - want / 2)))
    out.width = want
  }
  return out
}

/**
 * Tamanho de saída de ~1 MP na proporção do recorte, múltiplos de 16.
 * `capOneMp`: motores que cobram MP cheio (FLUX.2) ficam em até 1024².
 */
export function outputSize(aspect: number, capOneMp = false): Size {
  const target = 1_048_576
  let width = Math.sqrt(target * aspect)
  let height = width / aspect
  const r16 = (v: number) => Math.max(16, Math.round(v / 16) * 16)
  let s = { width: r16(width), height: r16(height) }
  if (capOneMp) {
    while (s.width * s.height > target) { width *= 0.99; height = width / aspect; s = { width: r16(width), height: r16(height) } }
  } else {
    while (s.width * s.height < target) { width *= 1.01; height = width / aspect; s = { width: r16(width), height: r16(height) } }
  }
  return s
}

/** Ganho por canal que leva o resultado de volta à cor do render; limite de ±25%. */
export function ringGains(orig: [number, number, number], res: [number, number, number]): [number, number, number] {
  return orig.map((o, i) => {
    const r = res[i]
    if (!(r > 1)) return 1
    return Math.max(0.8, Math.min(1.25, o / r))
  }) as [number, number, number]
}

/** Retângulo normalizado [x0, y0, x1, y1] → máscara. */
export function boxMask(box: [number, number, number, number], w: number, h: number): Uint8Array {
  const m = new Uint8Array(w * h)
  const x0 = Math.round(box[0] * w), x1 = Math.round(box[2] * w)
  const y0 = Math.round(box[1] * h), y1 = Math.round(box[3] * h)
  for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) m.fill(255, y * w + Math.max(0, x0), y * w + Math.min(w, x1))
  return m
}

export function coverage(mask: Uint8Array): number {
  let n = 0
  for (let i = 0; i < mask.length; i++) if (mask[i] > 127) n++
  return mask.length ? n / mask.length : 0
}

/** Máscara em PNG (alfa ou branco sobre preto) → 0/255 nas dimensões pedidas. */
export async function maskFromImage(buf: Buffer, w: number, h: number): Promise<Uint8Array> {
  const meta = await sharp(buf).metadata()
  const { data, info } = await sharp(buf).resize(w, h, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const n = w * h
  let alphaVaries = false
  if (meta.hasAlpha) for (let i = 0; i < n && !alphaVaries; i += 97) alphaVaries = data[i * 4 + 3] < 250
  const out = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const o = i * info.channels
    const on = alphaVaries ? data[o + 3] > 127 : (data[o] + data[o + 1] + data[o + 2]) / 3 > 127
    out[i] = on ? 255 : 0
  }
  return out
}

export function union(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length)
  for (let i = 0; i < a.length; i++) out[i] = a[i] > 127 || b[i] > 127 ? 255 : 0
  return out
}

export function grow(mask: Uint8Array, w: number, h: number, px: number): Uint8Array {
  return px > 0 ? dilate(mask, w, h, px) : mask
}

export const maskPng = (mask: Uint8Array, w: number, h: number) =>
  sharp(Buffer.from(mask), { raw: { width: w, height: h, channels: 1 } }).png().toBuffer()

export async function cropPng(buf: Buffer, r: Region): Promise<Buffer> {
  return sharp(buf).extract(r).png().toBuffer()
}

export function cropMask(mask: Uint8Array, w: number, r: Region): Uint8Array {
  const out = new Uint8Array(r.width * r.height)
  for (let y = 0; y < r.height; y++) {
    const src = (r.top + y) * w + r.left
    out.set(mask.subarray(src, src + r.width), y * r.width)
  }
  return out
}

/** Retângulo em volta do objeto com folga de `padFrac` do lado curto (remover). */
export function removalMask(mask: Uint8Array, w: number, h: number, padFrac = 0.04): Uint8Array {
  const b = bboxOf(mask, w, h)
  if (!b) return mask
  const pad = Math.round(Math.min(w, h) * padFrac)
  const x0 = Math.max(0, b.left - pad), x1 = Math.min(w, b.left + b.width + pad)
  const y0 = Math.max(0, b.top - pad), y1 = Math.min(h, b.top + b.height + pad)
  const out = new Uint8Array(w * h)
  for (let y = y0; y < y1; y++) out.fill(255, y * w + x0, y * w + x1)
  return out
}

/**
 * Separa a seleção em áreas distantes (as duas cadeiras de um escritório).
 *
 * Um recorte só, em volta de tudo, pega o que está entre elas (a estante) e o
 * motor se perde: inventa livros na cadeira, redesenha a outra (03/12). Cada
 * área separada vai num recorte próprio.
 *
 * Partes vizinhas do mesmo objeto (encosto e cabeceira) ficam juntas: o vão
 * entre as caixas, dividido pelo lado maior da parte MENOR, até `near` (0,5).
 * Acima de `maxAreas`, junta as mais próximas. Migalhas (< `minFrac` da
 * imagem) vão para a área mais perto.
 */
export function splitAreas(
  mask: Uint8Array, w: number, h: number,
  opts: { maxAreas?: number; near?: number; minFrac?: number } = {},
): Uint8Array[] {
  const maxAreas = opts.maxAreas ?? 3
  const near = opts.near ?? 0.5
  const minFrac = opts.minFrac ?? 0.0005

  // Rotula numa grade reduzida (≤ ~1 MP): rápido e ignora frestas de 1 px.
  const s = Math.max(1, Math.ceil(Math.sqrt((w * h) / 1_000_000)))
  const gw = Math.ceil(w / s), gh = Math.ceil(h / s)
  const grid = new Uint8Array(gw * gh)
  for (let y = 0; y < h; y++) {
    const gy = ((y / s) | 0) * gw
    for (let x = 0; x < w; x++) if (mask[y * w + x] > 127) grid[gy + ((x / s) | 0)] = 1
  }

  type Box = { x0: number; y0: number; x1: number; y1: number; n: number }
  const label = new Int32Array(gw * gh).fill(-1)
  const boxes: Box[] = []
  const stack: number[] = []
  for (let i = 0; i < grid.length; i++) {
    if (!grid[i] || label[i] >= 0) continue
    const id = boxes.length
    const b: Box = { x0: gw, y0: gh, x1: -1, y1: -1, n: 0 }
    label[i] = id; stack.push(i)
    while (stack.length) {
      const c = stack.pop()!
      const cx = c % gw, cy = (c / gw) | 0
      b.n++
      if (cx < b.x0) b.x0 = cx; if (cx > b.x1) b.x1 = cx
      if (cy < b.y0) b.y0 = cy; if (cy > b.y1) b.y1 = cy
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx, ny = cy + dy
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue
        const n = ny * gw + nx
        if (grid[n] && label[n] < 0) { label[n] = id; stack.push(n) }
      }
    }
    boxes.push(b)
  }
  if (boxes.length <= 1) return [mask]

  // Grupos: cada componente começa no seu; junta enquanto valer a regra.
  const group = boxes.map((_, i) => i)
  const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i])))
  const gbox = boxes.map(b => ({ ...b }))
  const side = (b: Box) => Math.max(b.x1 - b.x0 + 1, b.y1 - b.y0 + 1)
  const merged = (a: Box, b: Box): Box => ({
    x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), n: a.n + b.n,
  })
  const join = (a: number, b: number) => { const ra = find(a), rb = find(b); gbox[ra] = merged(gbox[ra], gbox[rb]); group[rb] = ra }
  const roots = () => [...new Set(group.map((_, i) => find(i)))]
  // Vão entre as caixas relativo ao tamanho da parte menor (0 = encostadas).
  const cost = (a: number, b: number) => {
    const A = gbox[a], B = gbox[b]
    const dx = Math.max(0, Math.max(A.x0, B.x0) - Math.min(A.x1, B.x1) - 1)
    const dy = Math.max(0, Math.max(A.y0, B.y0) - Math.min(A.y1, B.y1) - 1)
    return Math.max(dx, dy) / Math.min(side(A), side(B))
  }
  const minCells = (minFrac * w * h) / (s * s)

  // 1) Migalhas vão para o grupo de menor custo.
  for (const r of roots()) {
    if (gbox[r].n >= minCells) continue
    const others = roots().filter(o => o !== r && gbox[o].n >= minCells)
    if (!others.length) continue
    join(others.reduce((best, o) => (cost(r, o) < cost(r, best) ? o : best)), r)
  }
  // 2) Partes vizinhas se juntam; 3) acima do teto, junta as mais próximas.
  for (;;) {
    const rs = roots()
    let best: [number, number, number] | null = null
    for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) {
      const c = cost(rs[i], rs[j])
      if (!best || c < best[2]) best = [rs[i], rs[j], c]
    }
    if (!best || (best[2] > near && rs.length <= maxAreas)) break
    join(best[0], best[1])
  }

  const rs = roots()
  if (rs.length <= 1) return [mask]
  const index = new Map(rs.map((r, i) => [r, i]))
  const out = rs.map(() => new Uint8Array(w * h))
  for (let y = 0; y < h; y++) {
    const gy = ((y / s) | 0) * gw
    for (let x = 0; x < w; x++) {
      const p = y * w + x
      if (mask[p] <= 127) continue
      const l = label[gy + ((x / s) | 0)]
      if (l >= 0) out[index.get(find(l))!][p] = 255
    }
  }
  return out
}

/** Menor espessura da caixa da máscara, em px (rodapé, perfil, fita). */
export function thinness(mask: Uint8Array, w: number, h: number): number {
  const b = bboxOf(mask, w, h)
  return b ? Math.min(b.width, b.height) : 0
}

export function hexRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/**
 * Pintura sem IA: dentro da máscara, cada pixel vira a cor pedida vezes o
 * sombreamento do render (luminância ÷ mediana da superfície). Devolve a
 * imagem inteira; a borda suave fica por conta do `recompose`.
 */
export async function recolorInMask(base: Buffer, mask: Uint8Array, hex: string): Promise<Buffer> {
  const t = hexRgb(hex)
  if (!t) throw new Error('cor inválida')
  const { data, info } = await sharp(base).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const n = info.width * info.height
  const lum = (i: number) => 0.299 * data[i * 3] + 0.587 * data[i * 3 + 1] + 0.114 * data[i * 3 + 2]
  const hist = new Uint32Array(256)
  let cnt = 0
  for (let i = 0; i < n; i++) if (mask[i] > 127) { hist[Math.round(lum(i))]++; cnt++ }
  let acc = 0, med = 128
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= cnt / 2) { med = Math.max(1, v); break } }
  for (let i = 0; i < n; i++) {
    if (mask[i] <= 127) continue
    const k = lum(i) / med
    for (let c = 0; c < 3; c++) data[i * 3 + c] = Math.max(0, Math.min(255, Math.round(t[c] * k)))
  }
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } }).png().toBuffer()
}

/** Só exposição, sem IA: curva que leva a mediana ~30% acima (teto 165); `darker` escurece. */
export async function tonalAdjust(base: Buffer, darker = false): Promise<Buffer> {
  const { data, info } = await sharp(base).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const l: number[] = []
  for (let i = 0; i < data.length; i += 3 * 7) l.push(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2])
  l.sort((a, b) => a - b)
  const med = Math.max(1, Math.min(254, l[l.length >> 1] ?? 128))
  const target = darker ? med * 0.8 : Math.min(165, med * 1.3)
  const gamma = Math.max(0.55, Math.min(1.6, Math.log(target / 255) / Math.log(med / 255)))
  const lut = new Uint8Array(256).map((_, v) => Math.round(255 * Math.pow(v / 255, gamma)))
  for (let i = 0; i < data.length; i++) data[i] = lut[data[i]]
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } }).png().toBuffer()
}

/**
 * changeInside: diferença média dentro da máscara (0–1).
 * changedFrac: fração da máscara com mudança forte (algum canal > 48 níveis).
 * Um objeto inserido muda boa parte da área; o motor que devolve a imagem
 * igual fica perto de zero (03/12: 0,000–0,009 nas falhas, ≥ 0,17 no acerto).
 */
export interface Composed { png: Buffer; changeInside: number; changedFrac: number }

/** Diferença forte: algum canal muda mais que isto (0–255). */
const STRONG_DIFF = 48

/**
 * Cola o resultado do motor de volta no render, só dentro da máscara, com
 * borda suave. `result` é o recorte devolvido (qualquer tamanho).
 */
export async function recompose(opts: {
  base: Buffer
  baseW: number
  mask: Uint8Array
  region: Region
  result: Buffer
  feather: number
  matchColor?: boolean
  /**
   * Inserir: aproveita o que o motor desenhou até esta distância (px) fora da
   * máscara. O objeto às vezes sai um pouco deslocado da caixa e, colado só
   * dentro dela, virava uma folha solta ou sumia (03/12).
   */
  adoptPx?: number
}): Promise<Composed> {
  const { region: r } = opts
  const res = await sharp(opts.result).resize(r.width, r.height, { fit: 'fill' }).removeAlpha().raw().toBuffer()
  const orig = await sharp(opts.base).extract(r).removeAlpha().raw().toBuffer()
  let m = cropMask(opts.mask, opts.baseW, r)

  if (opts.matchColor !== false) {
    const outside = dilate(m, r.width, r.height, 6)
    const so = [0, 0, 0], sr = [0, 0, 0]
    let n = 0
    for (let i = 0; i < m.length; i++) {
      if (outside[i] > 127) continue
      for (let c = 0; c < 3; c++) { so[c] += orig[i * 3 + c]; sr[c] += res[i * 3 + c] }
      n++
    }
    if (n > 500) {
      const g = ringGains(so.map(v => v / n) as [number, number, number], sr.map(v => v / n) as [number, number, number])
      for (let i = 0; i < res.length; i++) res[i] = Math.min(255, Math.round(res[i] * g[i % 3]))
    }
  }

  const strong = (i: number) =>
    Math.abs(res[i * 3] - orig[i * 3]) > STRONG_DIFF ||
    Math.abs(res[i * 3 + 1] - orig[i * 3 + 1]) > STRONG_DIFF ||
    Math.abs(res[i * 3 + 2] - orig[i * 3 + 2]) > STRONG_DIFF

  if (opts.adoptPx && opts.adoptPx > 0) {
    // Mudança forte perto da máscara entra nela. Erode antes de crescer: tira
    // as bordas de 1 px que o motor desloca ao redesenhar o recorte inteiro.
    const zone = dilate(m, r.width, r.height, opts.adoptPx)
    let changed: Uint8Array = new Uint8Array(m.length)
    for (let i = 0; i < m.length; i++) if (zone[i] > 127 && strong(i)) changed[i] = 255
    changed = dilate(erode(changed, r.width, r.height, 2), r.width, r.height, 6)
    const merged = new Uint8Array(m.length)
    for (let i = 0; i < m.length; i++) merged[i] = m[i] > 127 || (changed[i] > 127 && zone[i] > 127) ? 255 : 0
    m = merged
  }

  let alpha = Buffer.from(m)
  if (opts.feather > 0) {
    // extractChannel(0) é obrigatório: o blur do sharp em raw de 1 canal devolve
    // 3 canais, e lido como 1 canal o alfa sai esticado 3× (bug da 1ª rodada do bench).
    alpha = await sharp(alpha, { raw: { width: r.width, height: r.height, channels: 1 } })
      .blur(opts.feather).extractChannel(0).raw().toBuffer()
    if (alpha.length !== m.length) throw new Error(`alfa com ${alpha.length} bytes para ${m.length} pixels`)
  }
  let diff = 0, inside = 0, strongN = 0
  const patch = Buffer.alloc(r.width * r.height * 4)
  for (let i = 0; i < m.length; i++) {
    patch[i * 4] = res[i * 3]; patch[i * 4 + 1] = res[i * 3 + 1]; patch[i * 4 + 2] = res[i * 3 + 2]
    patch[i * 4 + 3] = alpha[i]
    if (m[i] > 127) {
      inside++
      diff += (Math.abs(res[i * 3] - orig[i * 3]) + Math.abs(res[i * 3 + 1] - orig[i * 3 + 1]) + Math.abs(res[i * 3 + 2] - orig[i * 3 + 2])) / 765
      if (strong(i)) strongN++
    }
  }
  const patchPng = await sharp(patch, { raw: { width: r.width, height: r.height, channels: 4 } }).png().toBuffer()
  const png = await sharp(opts.base).removeAlpha().composite([{ input: patchPng, left: r.left, top: r.top }]).png().toBuffer()
  return { png, changeInside: inside ? diff / inside : 0, changedFrac: inside ? strongN / inside : 0 }
}
