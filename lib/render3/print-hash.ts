// Impressão digital do print do Renderizar 3.0. SERVER-ONLY.
//
// Cada envio ganha uma URL nova no bucket, então não dava para saber quantas
// vezes a pessoa renderizou o MESMO print (a equipe beta diz que faz 4 a 6
// tentativas por imagem; ver docs/REVISAO-MOTORES-3.0-2026-12-09.md). O dHash
// de 64 bits sobrevive a reenvio, reexportação do SketchUp no mesmo tamanho,
// compressão JPEG e pequenas mudanças de cor; muda quando muda a cena ou a
// câmera. Vai em renders.config_snapshot.printHash. Para agrupar no SQL:
// mesmo hash = mesmo print; distância de Hamming ≤ 10 = o mesmo print
// reexportado, recomprimido ou com pequenas mudanças (medido em 09/12 em 5
// prints do bench: mesmo print 0–7, prints diferentes 23–36).

/** dHash (16 hex) da imagem; null se não der para ler. Nunca lança. */
export async function printHash(input: Buffer): Promise<string | null> {
  try {
    const sharp = (await import('sharp')).default
    // 9×8 em cinza: cada linha compara 8 pares de vizinhos → 64 bits. Antes,
    // uma redução intermediária com média de área tira o ruído do JPEG; e a
    // margem de 2 níveis evita que paredes lisas (vizinhos iguais) virem bit
    // aleatório a cada reexportação.
    const { data } = await sharp(input).rotate().greyscale()
      .resize(144, 128, { fit: 'fill', kernel: 'cubic' })
      .resize(9, 8, { fit: 'fill', kernel: 'cubic' })
      .raw().toBuffer({ resolveWithObject: true })
    if (data.length < 72) return null
    let hex = ''
    for (let row = 0; row < 8; row++) {
      let byte = 0
      for (let col = 0; col < 8; col++) {
        const i = row * 9 + col
        byte = (byte << 1) | (data[i] > data[i + 1] + 2 ? 1 : 0)
      }
      hex += byte.toString(16).padStart(2, '0')
    }
    return hex
  } catch {
    return null
  }
}

/** Distância de Hamming entre dois dHash de 16 hex (0–64). */
export function printHashDistance(a: string, b: string): number {
  if (!/^[0-9a-f]{16}$/.test(a) || !/^[0-9a-f]{16}$/.test(b)) return 64
  let d = 0
  for (let i = 0; i < 16; i += 2) {
    let x = parseInt(a.slice(i, i + 2), 16) ^ parseInt(b.slice(i, i + 2), 16)
    while (x) { d += x & 1; x >>= 1 }
  }
  return d
}
