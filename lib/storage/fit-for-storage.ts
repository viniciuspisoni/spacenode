// Cabe no bucket? SERVER-ONLY (sharp).
//
// O bucket recusa objeto acima de 15 MB, e um PNG de 4096 px com textura
// (piso, madeira) passa disso — no Editar 3.0 desde 03/12 e no Renderizar 3.0
// em 4K desde 09/12. Acima do teto, grava JPEG de alta qualidade: sem
// diferença visível, e a geração já paga não se perde no upload.

import sharp from 'sharp'

export const PNG_MAX_BYTES = 14 * 1024 * 1024

export async function fitForStorage(png: Buffer): Promise<{ buffer: Buffer; mime: string }> {
  if (png.length <= PNG_MAX_BYTES) return { buffer: png, mime: 'image/png' }
  for (const quality of [95, 90, 85]) {
    const jpg = await sharp(png).jpeg({ quality, chromaSubsampling: '4:4:4', mozjpeg: true }).toBuffer()
    if (jpg.length <= PNG_MAX_BYTES) return { buffer: jpg, mime: 'image/jpeg' }
  }
  return { buffer: await sharp(png).jpeg({ quality: 80, mozjpeg: true }).toBuffer(), mime: 'image/jpeg' }
}
