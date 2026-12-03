// Prepara o quadro inicial antes do motor: corrige rotação EXIF, recorta ao
// formato escolhido (o Kling segue a proporção da imagem, então o recorte é
// o que define 16:9 ou 9:16) e limita a 2048 px no maior lado. O recorte é
// central — a mesma moldura que a prévia mostra antes do clique.

import sharp from 'sharp'
import type { FormatId } from './engines'

const MAX_SIDE = 2048
const MIN_RATIO = 0.4
const MAX_RATIO = 2.5

export function targetRatio(format: FormatId, width: number, height: number): number {
  if (format === '16:9') return 16 / 9
  if (format === '9:16') return 9 / 16
  return Math.min(MAX_RATIO, Math.max(MIN_RATIO, width / height))
}

export async function prepareFirstFrame(input: Buffer, format: FormatId): Promise<Buffer> {
  const rotated = sharp(input, { failOn: 'error' }).rotate()
  const { data, info } = await rotated.toBuffer({ resolveWithObject: true })
  const ratio = targetRatio(format, info.width, info.height)

  let cropW = info.width
  let cropH = Math.round(info.width / ratio)
  if (cropH > info.height) {
    cropH = info.height
    cropW = Math.round(info.height * ratio)
  }
  const left = Math.max(0, Math.floor((info.width - cropW) / 2))
  const top = Math.max(0, Math.floor((info.height - cropH) / 2))

  return sharp(data)
    .extract({ left, top, width: cropW, height: cropH })
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 92, mozjpeg: true })
    .toBuffer()
}
