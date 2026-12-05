// Planta Humanizada 3.0 · ajuste da saída do motor. SERVER-ONLY (sharp).
//
// Os nomes dos ambientes são desenhados nas posições lidas no ORIGINAL, em
// fração da imagem. Isso só vale se a saída tiver a mesma proporção: o
// Seedream em auto_2K e o Nano Banana em aspect 'auto' arredondam o tamanho
// (múltiplos de 16/64), o que muda a proporção em ~1%. Até PLAN3_ASPECT_STRETCH_MAX
// a imagem é esticada para a proporção exata (o motor desenhou a planta
// inteira no quadro; esticar 1–3% não se vê). Acima disso o motor recortou ou
// pôs margem: a imagem fica como veio e os nomes ficam desligados.

import sharp from 'sharp'
import { PLAN3_ASPECT_STRETCH_MAX } from './config'

export interface Plan3Fitted {
  png: Buffer
  width: number
  height: number
  /** |aspecto da saída − aspecto do original| / aspecto do original, antes do ajuste. */
  aspectDelta: number
  /** true = mesma proporção do original (nomes alinham). */
  aligned: boolean
}

export async function fitPlan3Output(output: Buffer, original: { width: number; height: number }): Promise<Plan3Fitted> {
  const meta = await sharp(output).metadata()
  const ow = meta.width ?? 0
  const oh = meta.height ?? 0
  if (!ow || !oh || !original.width || !original.height) throw new Error('saída do motor sem dimensões')

  const target = original.width / original.height
  const aspectDelta = Math.abs(ow / oh - target) / target

  if (aspectDelta > PLAN3_ASPECT_STRETCH_MAX) {
    const png = meta.format === 'png' ? output : await sharp(output).png().toBuffer()
    return { png, width: ow, height: oh, aspectDelta, aligned: false }
  }

  // Mantém o lado maior que o motor entregou e acerta o outro.
  const long = Math.max(ow, oh)
  const width = target >= 1 ? long : Math.round(long * target)
  const height = target >= 1 ? Math.round(long / target) : long
  if (width === ow && height === oh) {
    const png = meta.format === 'png' ? output : await sharp(output).png().toBuffer()
    return { png, width, height, aspectDelta, aligned: true }
  }
  const png = await sharp(output).resize(width, height, { fit: 'fill', kernel: 'lanczos3' }).png().toBuffer()
  return { png, width, height, aspectDelta, aligned: true }
}
