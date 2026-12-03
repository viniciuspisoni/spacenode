// Correção de exposição do Renderizar 3.0 (vinda do bench, tests/bench3).
// Todo motor devolve o render mais escuro que o print, e "luz" foi o motivo
// nº 1 de reprovação nos rótulos do dono. A correção é grátis, em sharp,
// depois da geração: curva de potência por canal que SÓ clareia, preserva
// preto e branco e leva a mediana do render 60% do caminho até a do print.
// No A/B cego (30/11) o dono preferiu a corrigida 16×6 e o aceite subiu de
// 16/32 para 23/32.
//
// SERVER-ONLY (sharp).

import sharp from 'sharp'

const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b

/** Mediana de luminância (0..255) numa miniatura. */
export async function medianLuma(input: Buffer | string): Promise<number> {
  const { data } = await sharp(input).resize(256, 256, { fit: 'inside' }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const l: number[] = []
  for (let i = 0; i < data.length; i += 3) l.push(luma(data[i], data[i + 1], data[i + 2]))
  l.sort((a, b) => a - b)
  return l[l.length >> 1]
}

/** Expoente que leva a mediana `from` até `to` (0..255); só clareia, com limite. */
export function brightenGamma(from: number, to: number, minGamma = 0.6): number {
  if (to <= from || from <= 0) return 1
  const g = Math.log(to / 255) / Math.log(from / 255)
  return Math.max(minGamma, Math.min(1, g))
}

export interface ExposureFix { png: Buffer; gamma: number; before: number; after: number; target: number }

/**
 * Casa a exposição do render com a do print original.
 * strength = fração da distância de medianas a percorrer (1 = igual ao print).
 */
export async function matchExposure(render: Buffer, original: Buffer | string, strength = 0.6): Promise<ExposureFix> {
  const before = await medianLuma(render)
  const ref = await medianLuma(original)
  const target = before + Math.max(0, ref - before) * strength
  const gamma = brightenGamma(before, target)
  const lut = new Uint8Array(256)
  for (let v = 0; v < 256; v++) lut[v] = Math.round(255 * Math.pow(v / 255, gamma))
  const { data, info } = await sharp(render).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  for (let i = 0; i < data.length; i++) data[i] = lut[data[i]]
  const png = await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } }).png().toBuffer()
  return { png, gamma, before, after: await medianLuma(png), target }
}
