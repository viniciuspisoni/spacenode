import { amount, obj } from './aggregate'

export const COST_TARIFF_VERSION = '2026-12-09'
export const COST_TARIFF_SOURCES = ['https://fal.ai/models/fal-ai/nano-banana-pro/edit', 'https://fal.ai/models/fal-ai/nano-banana-2/edit', 'https://cloud.google.com/gemini-enterprise-agent-platform/generative-ai/pricing', 'https://fal.ai/models/google/nano-banana-2.1/edit', 'https://fal.ai/models/microsoft/mai-image-2.7/flash/edit', 'https://fal.ai/models/microsoft/mai-image-2.7/edit', 'https://fal.ai/models/bytedance/seedream/v5.5/edit']
// US$ por milhão de tokens: [entrada, entrada em cache, texto/pensamento de saída, imagem de saída].
// Nano Banana 2.1 e 3 (mesma tabela): imagem a US$ 30/M (US$ 0,0504 por 1680
// tokens = o preço público de 2K); entrada e texto = tabela do fal sem o
// acréscimo de 17,65% do fal. Conferir na fatura do GCP.
const GOOGLE_IMAGE_RATES: Record<string, readonly number[]> = {
  'gemini-3.1-flash-image': [0.5, 0.05, 3, 60],
  'gemini-3-pro-image': [2, 0.2, 12, 120],
  'gemini-nano-banana-2.1': [1.5, 0.15, 7.5, 30],
  'gemini-nano-banana-3': [1.5, 0.15, 7.5, 30],
}
/** Standard Global estimates. Incomplete usage remains unknown. */
export function googleImageUsageUsd(model: string, raw: unknown, location = 'global'): number | null {
  if (location !== 'global') return null
  const u = obj(raw), input = amount(u.promptTokenCount), output = amount(u.candidatesTokenCount)
  const cached = amount(u.cachedContentTokenCount) ?? 0, thoughts = amount(u.thoughtsTokenCount) ?? 0
  if (input === null || output === null || cached > input) return null
  const rates = GOOGLE_IMAGE_RATES[model] ?? null
  if (!rates || !Array.isArray(u.candidatesTokensDetails)) return null
  const details = u.candidatesTokensDetails.map(obj)
  const image = details.filter(d => d.modality === 'IMAGE').reduce((sum, d) => sum + (amount(d.tokenCount) ?? 0), 0)
  if (image <= 0 || image > output || details.some(d => !['TEXT', 'IMAGE'].includes(String(d.modality)) || amount(d.tokenCount) === null)) return null
  return ((input - cached) * rates[0] + cached * rates[1] + (output - image + thoughts) * rates[2] + image * rates[3]) / 1_000_000
}
export function falGoogleImageUsd(endpoint: string, input: Record<string, unknown>, outputs: number): number | null {
  if (!Number.isInteger(outputs) || outputs < 1) return null
  const resolution = String(input.resolution ?? '1K').toUpperCase(), search = input.enable_web_search === true || input.enable_google_search === true ? 0.015 : 0
  if (endpoint === 'fal-ai/nano-banana-pro/edit') { if (!['1K', '2K', '4K'].includes(resolution)) return null; return outputs * (resolution === '4K' ? 0.3 : 0.15) + search }
  if (endpoint === 'fal-ai/nano-banana-2/edit') {
    const multiplier = { '0.5K': 0.75, '1K': 1, '2K': 1.5, '4K': 2 }[resolution]
    if (multiplier === undefined) return null
    return outputs * 0.08 * multiplier + search + (input.thinking_level === 'high' ? 0.002 : 0)
  }
  // Nano Banana 2.1 (Quasar 3.0) e 3 (Regulus 3.0; mesma tabela, conferida em
  // 23/12/2026) no fal cobram por token — página conferida em 09/12/2026: entrada US$ 1,764/M, texto e raciocínio US$ 8,823/M, imagem
  // US$ 35,294/M; ~1.120 tokens de imagem em 1K, 1.680 em 2K, 3.780 em 4K;
  // ~1.120 tokens por imagem de entrada; busca e raciocínio sem taxa fixa, e
  // num_images > 1 cobra prompt e entradas de novo por saída. O fal não devolve
  // o uso, então fica de fora o raciocínio: é um piso (2K com o print ≈ US$ 0,062).
  if (endpoint === 'google/nano-banana-2.1/edit' || endpoint === 'google/nano-banana-3/edit') {
    const imageTokens = ({ '1K': 1120, '2K': 1680, '4K': 3780 } as Record<string, number>)[resolution]
    if (imageTokens === undefined) return null
    const inputImages = Array.isArray(input.image_urls) ? input.image_urls.length : 0
    const promptTokens = typeof input.prompt === 'string' ? Math.ceil(input.prompt.length / 4) : 0
    return outputs * (imageTokens * 35.294 + (inputImages * 1120 + promptTokens) * 1.764) / 1_000_000
  }
  return null
}

// ── Motores do 3.0 que o provedor não mede ─────────────────────────────────
// MAI e Seedream 5.5 não devolvem uso de tokens nem preço na resposta. A
// estimativa sai das páginas de preço (09/12/2026) e do tamanho real da saída.

/** MAI cobra por token; a página do fal iguala 1K (~1 megapixel) a 1.024 tokens de imagem. */
const MAI_RATES: Record<string, { text: number; imageIn: number; imageOut: number }> = {
  'microsoft/mai-image-2.7/flash/edit': { text: 1.75, imageIn: 2.5, imageOut: 10 },
  'microsoft/mai-image-2.7/edit': { text: 5, imageIn: 8, imageOut: 34 },
}
const SEEDREAM_55_FAL = 'bytedance/seedream/v5.5/edit'

export interface ImageOutputSize { width?: number; height?: number }

function validSizes(outputs: readonly ImageOutputSize[]): Array<{ width: number; height: number }> | null {
  if (!outputs.length) return null
  const sizes = outputs.map(o => ({ width: Number(o.width), height: Number(o.height) }))
  return sizes.every(s => s.width > 0 && s.height > 0) ? sizes : null
}

/** Estimativa por chamada no fal para MAI 2.7 (Flash e normal) e Seedream 5.5. Outros endpoints: null. */
export function falImageEstimateUsd(endpoint: string, input: Record<string, unknown>, outputs: readonly ImageOutputSize[]): number | null {
  const sizes = validSizes(outputs)
  if (!sizes) return null
  const inputImages = Array.isArray(input.image_urls) ? input.image_urls.length : 0
  const mai = MAI_RATES[endpoint]
  if (mai) {
    const textTokens = Math.ceil(String(input.prompt ?? '').length / 4)
    return sizes.reduce((sum, s) => {
      const outTokens = (s.width * s.height / 1_048_576) * 1024
      return sum + (textTokens * mai.text + inputImages * 1024 * mai.imageIn + outTokens * mai.imageOut) / 1_000_000
    }, 0)
  }
  if (endpoint === SEEDREAM_55_FAL) {
    // Por imagem de saída, pela área; mais US$ 0,012 por imagem de entrada, por saída.
    return sizes.reduce((sum, s) => {
      const px = s.width * s.height
      const out = px <= 2_601_123 ? 0.03 : px <= 4_624_220 ? 0.0525 : 0.1185
      return sum + out + 0.012 * inputImages
    }, 0)
  }
  return null
}

/**
 * Seedream 5.5 direto na ModelArk (dola-seedream-5-5-*): teto da tabela pública
 * (US$ 0,020–0,035 por imagem + US$ 0,008 por imagem de entrada, 11/2026).
 * Usa o teto de propósito, para a margem não parecer melhor do que é. Conferir
 * no faturamento da BytePlus.
 */
export function arkSeedream55Usd(inputImages: number, outputs = 1): number | null {
  if (!Number.isInteger(inputImages) || inputImages < 0 || !Number.isInteger(outputs) || outputs < 1) return null
  return outputs * (0.035 + 0.008 * inputImages)
}
