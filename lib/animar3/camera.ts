// Animar 3.0 · câmera curta do H3 (minimax/h3-max/camera-controls).
//
// O preset do H3 anda uma unidade inteira, a profundidade do conteúdo mais
// próximo do quadro: a câmera chega no primeiro objeto e o modelo inventa o
// resto do ambiente (bench de 05/12/2026: pia e espelho num banheiro, árvore
// nova numa praça, pérgola sem o ripado). Passando a câmera quadro a quadro e
// andando só 0,18 a 0,22 unidade, a cena se manteve nos 6 casos do bench.
//
// Convenção OpenCV: X à direita, Y para baixo, a câmera olha para +Z. Só o
// movimento relativo à primeira pose conta, então a primeira é a identidade.

import type { TakeId } from '@/lib/video/direction/takes'

export const H3_SHORT = {
  /** Poses no clipe inteiro; o H3 distribui igualmente no tempo. */
  frames: 25,
  dolly: 0.2,
  truck: 0.18,
  arcTruck: 0.22,
  /** Giro para dentro no arco, para o volume seguir no centro (graus). */
  arcYawDeg: 4,
} as const

export interface H3CameraPoses {
  camera_poses: { convention: 'opencv'; c2w: number[][][] }
  camera_poses_scale: number
}

/** Movimentos que o H3 faz com câmera curta. "Câmera fixa" fica fora: o H3
 *  congela a cena, então nada se mexeria. */
export const H3_TAKES: readonly TakeId[] = ['aproximar', 'afastar', 'deslizar', 'revelar', 'detalhe']

export function h3ShortPoses(take: TakeId): H3CameraPoses | null {
  let dx = 0
  let dz = 0
  let yawDeg = 0
  switch (take) {
    case 'aproximar':
    case 'detalhe':
      dz = H3_SHORT.dolly
      break
    case 'afastar':
      dz = -H3_SHORT.dolly
      break
    case 'deslizar':
      dx = H3_SHORT.truck
      break
    case 'revelar':
      dx = H3_SHORT.arcTruck
      yawDeg = H3_SHORT.arcYawDeg
      break
    default:
      return null
  }
  const round = (n: number) => Math.round(n * 1e6) / 1e6 + 0
  const c2w: number[][][] = []
  for (let i = 0; i < H3_SHORT.frames; i++) {
    const t = i / (H3_SHORT.frames - 1)
    // Entrada e saída suaves.
    const s = 0.5 - 0.5 * Math.cos(Math.PI * t)
    // Andando para a direita, gira para a esquerda (eixo Y, ângulo negativo).
    const a = (-yawDeg * s * Math.PI) / 180
    c2w.push([
      [round(Math.cos(a)), 0, round(Math.sin(a)), round(dx * s)],
      [0, 1, 0, 0],
      [round(-Math.sin(a)), 0, round(Math.cos(a)), round(dz * s)],
      [0, 0, 0, 1],
    ])
  }
  return { camera_poses: { convention: 'opencv', c2w }, camera_poses_scale: 1 }
}
