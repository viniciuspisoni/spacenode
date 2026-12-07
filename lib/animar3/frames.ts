// Animar 3.0 · quadros enviados ao motor. SERVER-ONLY (sharp).
//
// O inicial é o do Animar (prepareFirstFrame: EXIF, recorte central no
// formato, até 2048 px). O final passa pelo mesmo recorte e depois é levado
// às medidas exatas do inicial: o Kling interpola entre dois quadros e
// medidas diferentes viram zoom ou faixa no meio do vídeo.

import sharp from 'sharp'
import { prepareFirstFrame } from '@/lib/video/direction/prepareImage'
import type { FormatId } from '@/lib/video/direction/engines'

export async function frameSize(frame: Buffer): Promise<{ width: number; height: number }> {
  const meta = await sharp(frame).metadata()
  if (!meta.width || !meta.height) throw new Error('Quadro sem medidas')
  return { width: meta.width, height: meta.height }
}

export async function prepareEndFrame(
  input: Buffer,
  format: FormatId,
  size: { width: number; height: number },
): Promise<Buffer> {
  const cropped = await prepareFirstFrame(input, format)
  return sharp(cropped)
    .resize(size.width, size.height, { fit: 'cover', position: 'centre' })
    .jpeg({ quality: 92, mozjpeg: true })
    .toBuffer()
}
