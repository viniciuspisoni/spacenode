// Ampliar 3.0 · escala. Lógica pura, sem rede: a tela e a rota usam as mesmas
// regras (a rota confere de novo com as dimensões medidas no servidor).
//
// Duas escalas, 2× e 4×, pelo MESMO preço (lib/upscale3/config). O teto é o
// do motor principal, o Bria Increase Resolution: 8192 px no lado maior da
// saída, e ele só faz 2× ou 4×.
//
//   • 2×: entrada até 4096 px, ampliada inteira (um render 2K vira 4K).
//   • 4×: entrada até 2048 px, ampliada inteira (um render 2K horizontal vira
//     8192×4608). Entre 2048 e 4096 px a entrada é REDUZIDA antes para 2048 px
//     no lado maior e sai com 8192 px: é o que leva os renders em retrato do
//     3.0 (Antares 1856×2320, Altair 1844×2304) a 8K. Perde ~12% da resolução
//     de origem antes de ampliar (decisão do dono, 04/12/2026).
//   • acima de 4096 px: a imagem já é grande demais; as duas opções ficam
//     desabilitadas na tela, com o motivo.

export type Upscale3Factor = 2 | 4

export const UPSCALE3_FACTORS: readonly Upscale3Factor[] = [2, 4]

/** Lado maior máximo da imagem entregue (teto do Bria Increase Resolution). */
export const UPSCALE3_MAX_OUTPUT_SIDE = 8192

/** Lado maior máximo da imagem enviada: até aqui as duas escalas funcionam. */
export const UPSCALE3_MAX_INPUT_SIDE = UPSCALE3_MAX_OUTPUT_SIDE / 2

/** Teto do arquivo de origem (área de upload direto 'upscale-source'). */
export const UPSCALE3_MAX_SOURCE_BYTES = 15 * 1024 * 1024

export interface Upscale3Dims {
  width: number
  height: number
}

export function isUpscale3Factor(v: unknown): v is Upscale3Factor {
  return v === 2 || v === 4
}

const longSide = (d: Upscale3Dims) => Math.max(d.width, d.height)

/** Entrada × fator, sem nenhum ajuste (o que o motor devolve). */
export function outputDims(d: Upscale3Dims, f: Upscale3Factor): Upscale3Dims {
  return { width: d.width * f, height: d.height * f }
}

/** Lado maior que o motor aceita nesta escala sem passar do teto. */
export function engineMaxInputSide(f: Upscale3Factor): number {
  return Math.floor(UPSCALE3_MAX_OUTPUT_SIDE / f)
}

/** A imagem pode ser ampliada (em qualquer das duas escalas)? */
export function fitsUpscale3(d: Upscale3Dims): boolean {
  return longSide(d) <= UPSCALE3_MAX_INPUT_SIDE
}

/**
 * Medidas que vão ao motor: a própria imagem ou, quando a escala passaria do
 * teto, ela reduzida para o lado maior caber exato (2048 px no 4×).
 */
export function engineInput(d: Upscale3Dims, f: Upscale3Factor): Upscale3Dims {
  const max = engineMaxInputSide(f)
  const long = longSide(d)
  if (long <= max) return d
  const k = max / long
  return d.width >= d.height
    ? { width: max, height: Math.max(1, Math.round(d.height * k)) }
    : { width: Math.max(1, Math.round(d.width * k)), height: max }
}

/** A imagem é reduzida antes de ampliar nesta escala? */
export function reducedBeforeUpscale(d: Upscale3Dims, f: Upscale3Factor): boolean {
  return longSide(d) > engineMaxInputSide(f)
}

/** Medidas da imagem entregue para esta imagem e escala. */
export function resultDims(d: Upscale3Dims, f: Upscale3Factor): Upscale3Dims {
  return outputDims(engineInput(d, f), f)
}

export function availableFactors(d: Upscale3Dims): Upscale3Factor[] {
  return fitsUpscale3(d) ? [...UPSCALE3_FACTORS] : []
}

/**
 * Rótulo de resolução pelo lado maior, nos limiares dos padrões UHD: 8K a
 * partir de 7680 px, 4K a partir de 3840 px. Abaixo disso, nenhum.
 */
export function resolutionTag(d: Upscale3Dims): '8K' | '4K' | null {
  const long = longSide(d)
  if (long >= 7680) return '8K'
  if (long >= 3840) return '4K'
  return null
}

export type Upscale3Target = '4K' | '8K'

export const UPSCALE3_TARGETS: readonly Upscale3Target[] = ['4K', '8K']

/**
 * Escala que leva a imagem ao alvo: a MENOR cuja saída tem o rótulo pedido
 * (resolutionTag). É o que o botão "Ampliar 4K / 8K" do Renderizar 3.0 manda.
 *
 *   • render 2K (lado maior 2048): 4K = 2× (4096 px), 8K = 4× (8192 px)
 *   • render menor (retrato 1280×1600 do Rigel): 4K = 4× (6400 px); 8K não
 *     chega (null) e o botão some, em vez de prometer o que não entrega
 *   • imagem que já é 4K: 4K = null; 8K = 2×
 */
export function factorForTarget(d: Upscale3Dims, target: Upscale3Target): Upscale3Factor | null {
  if (!fitsUpscale3(d)) return null
  return UPSCALE3_FACTORS.find(f => resolutionTag(resultDims(d, f)) === target) ?? null
}

/**
 * Escala marcada ao abrir a imagem: 2×, que leva um render 2K a 4K com um
 * arquivo que ainda se manda por e-mail. O 4× (8K, prancha, impressão) é um
 * toque e custa o mesmo. Sem nenhum fator possível, null: a imagem já é
 * grande demais para ampliar.
 */
export function defaultFactor(d: Upscale3Dims | null): Upscale3Factor | null {
  if (!d) return 2
  return availableFactors(d)[0] ?? null
}
