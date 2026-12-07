// Reduz uma imagem NO NAVEGADOR antes do upload. CLIENT-ONLY.
//
// Renders de 4K em PNG passam fácil de 15–40 MB, e o upload direto tem teto
// por área (15 MB no render-source; o bucket também). O servidor já limita a
// imagem a 4096 px no lado maior (lib/storage/normalize-image), então reduzir
// aqui para os mesmos 4096 px não perde nada que ia chegar ao motor — só
// deixa o arquivo caber.
//
// Só mexe quando precisa: arquivo dentro do limite e lado maior ≤ maxSide
// volta intocado. Saída em JPEG de alta qualidade (PNG de render grande não
// cabe nem reduzido); a qualidade desce em passos até caber.

export interface ShrinkOptions {
  /** Lado maior máximo, em px. */
  maxSide?: number
  /** Tamanho máximo do arquivo de saída, em bytes. */
  maxBytes?: number
}

const QUALITIES = [0.92, 0.86, 0.8, 0.72]

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Não foi possível reduzir a imagem.'))), 'image/jpeg', quality))
}

export async function shrinkImageFile(file: File, opts: ShrinkOptions = {}): Promise<File> {
  const maxSide = opts.maxSide ?? 4096
  const maxBytes = opts.maxBytes ?? 14 * 1024 * 1024

  // createImageBitmap aplica a rotação do EXIF (foto de celular deitada).
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  try {
    const longest = Math.max(bitmap.width, bitmap.height)
    if (file.size <= maxBytes && longest <= maxSide) return file

    const scale = Math.min(1, maxSide / longest)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Não foi possível reduzir a imagem.')
    // Fundo branco: PNG com transparência viraria preto no JPEG.
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)

    for (const q of QUALITIES) {
      const blob = await toBlob(canvas, q)
      if (blob.size <= maxBytes || q === QUALITIES[QUALITIES.length - 1]) {
        if (blob.size > maxBytes) throw new Error('Imagem grande demais, mesmo reduzida.')
        const name = file.name.replace(/\.[^.]+$/, '') + '.jpg'
        return new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() })
      }
    }
    throw new Error('Imagem grande demais, mesmo reduzida.')
  } finally {
    bitmap.close()
  }
}
