// Ampliar 3.0 · escala. Lógica pura, sem rede: a tela e a rota usam as mesmas
// regras (a rota confere de novo com as dimensões medidas no servidor).
//
// Duas escalas, 2× e 4×, pelo MESMO preço (lib/upscale3/config). O teto é o
// do motor principal, o Bria Increase Resolution: 8192 px no lado maior da
// saída. Por isso o 4× só existe até 2048 px de entrada (um render 2K do 3.0
// cabe exato) e o 2× até 4096 px. Acima disso a opção fica desabilitada na
// tela, com o motivo, em vez de cair num motor de reserva (decisão do dono,
// 04/12/2026, depois do bench em tests/bench3/ampliar).

export type Upscale3Factor = 2 | 4

export const UPSCALE3_FACTORS: readonly Upscale3Factor[] = [2, 4]

/** Lado maior máximo da imagem entregue (teto do Bria Increase Resolution). */
export const UPSCALE3_MAX_OUTPUT_SIDE = 8192

/** Teto do arquivo de origem (área de upload direto 'upscale-source'). */
export const UPSCALE3_MAX_SOURCE_BYTES = 15 * 1024 * 1024

export interface Upscale3Dims {
  width: number
  height: number
}

export function isUpscale3Factor(v: unknown): v is Upscale3Factor {
  return v === 2 || v === 4
}

export function outputDims(d: Upscale3Dims, f: Upscale3Factor): Upscale3Dims {
  return { width: d.width * f, height: d.height * f }
}

/** A saída deste fator cabe no teto do motor? */
export function fitsFactor(d: Upscale3Dims, f: Upscale3Factor): boolean {
  return Math.max(d.width, d.height) * f <= UPSCALE3_MAX_OUTPUT_SIDE
}

export function availableFactors(d: Upscale3Dims): Upscale3Factor[] {
  return UPSCALE3_FACTORS.filter(f => fitsFactor(d, f))
}

/** Lado maior de entrada até onde um fator ainda cabe. */
export function maxInputSideFor(f: Upscale3Factor): number {
  return Math.floor(UPSCALE3_MAX_OUTPUT_SIDE / f)
}

/**
 * Escala marcada ao abrir a imagem: 2×, que leva um render 2K a 4K com um
 * arquivo que ainda se manda por e-mail. O 4× (prancha, impressão) é um toque
 * e custa o mesmo. Sem nenhum fator possível, null: a imagem já é grande
 * demais para ampliar.
 */
export function defaultFactor(d: Upscale3Dims | null): Upscale3Factor | null {
  if (!d) return 2
  return availableFactors(d)[0] ?? null
}
