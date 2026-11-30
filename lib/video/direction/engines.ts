// Animar 3.0 · motores de vídeo.
//
// Escolha (30/11/2026), pelo ranking público de imagem→vídeo da Artificial
// Analysis (AA-Video-I2V v2.1) e pelos testes de archviz publicados:
//
//   Principal  Kling 4.0, 1080p  — #3 no ranking sem áudio, #6 com áudio,
//              quadro inicial e final, 3–30 s, segue a proporção da imagem.
//              Num teste de 7 cenas de casa contra Veo 3.1 e Seedance 2.5,
//              nenhum dos três deformou paredes; Kling saiu com melhor custo.
//   Reserva    Seedance 2.5 Flash, 720p — #8 com áudio, outro fabricante.
//              Entra só se o envio ao principal falhar, pra não perder o take.
//
// Veo 3.1 (motor anterior) caiu para #31–34 no mesmo ranking. MAGI-2 (#1,
// US$ 0,08/s) não está na fal; fica para a rodada de benchmark.
//
// O usuário nunca escolhe motor: escolhe take, formato e duração. O preço em
// nodes é fixado pelo motor principal; a reserva custa menos.

export type DurationId = '5' | '10'
export type FormatId = '16:9' | '9:16' | 'original'

export const DURATIONS: DurationId[] = ['5', '10']
export const FORMATS: FormatId[] = ['16:9', '9:16', 'original']

export function isDurationId(v: unknown): v is DurationId {
  return v === '5' || v === '10'
}
export function isFormatId(v: unknown): v is FormatId {
  return v === '16:9' || v === '9:16' || v === 'original'
}

export interface EngineInput {
  imageUrl: string
  prompt: string
  duration: DurationId
}

export interface Engine {
  /** Endpoint fal; também é o id gravado em renders.style. */
  id: string
  label: string
  resolution: '1080p' | '720p'
  /** Preço de lista da fal por segundo, na resolução usada, sem áudio. */
  usdPerSecond: number
  buildInput: (input: EngineInput) => Record<string, unknown>
}

export const KLING_4: Engine = {
  id: 'kling/v4/image-to-video',
  label: 'Kling 4.0',
  resolution: '1080p',
  // fal: US$ 0,157/s a 720p; 1080p cotado a US$ 1,175 por 5 s em 26/11/2026.
  usdPerSecond: 0.235,
  buildInput: ({ imageUrl, prompt, duration }) => ({
    start_image_url: imageUrl,
    prompt,
    duration: Number(duration),
    resolution: '1080p',
    hdr: false,
  }),
}

export const SEEDANCE_25_FLASH: Engine = {
  id: 'bytedance/seedance-2.5/flash/image-to-video',
  label: 'Seedance 2.5 Flash',
  resolution: '720p',
  // Cobrado por token; ≈ US$ 9/min a 720p segundo a Artificial Analysis.
  usdPerSecond: 0.15,
  buildInput: ({ imageUrl, prompt, duration }) => ({
    image_url: imageUrl,
    prompt,
    duration,
    resolution: '720p',
    aspect_ratio: 'auto',
    generate_audio: false,
    codec: 'H264',
  }),
}

export const PRIMARY_ENGINE = KLING_4
export const FALLBACK_ENGINE = SEEDANCE_25_FLASH

const ENGINES = [KLING_4, SEEDANCE_25_FLASH]

export function getEngine(id: string): Engine | undefined {
  return ENGINES.find(e => e.id === id)
}

// ── Preço ───────────────────────────────────────────────────────────────────
// Mesma conta do piloto (docs/ANIMAR-V3.md): contribuição ≥ 70% sobre a
// receita líquida por node do Essence anual (R$ 111,75 / 800), câmbio de
// trabalho R$ 6,00, 15% de reserva para tentativas cobradas e US$ 0,02 de
// entrega por vídeo. Arredonda para múltiplo de 5.

export const PRICING_POLICY = {
  revenuePerNodeBRL: 111.75 / 800,
  revenueDeduction: 0.05,
  minimumMargin: 0.70,
  fx: 6,
  retryReserve: 0.15,
  deliveryUSD: 0.02,
} as const

export function providerCostUSD(engine: Engine, duration: DurationId): number {
  return engine.usdPerSecond * Number(duration)
}

export function nodesFor(duration: DurationId, engine: Engine = PRIMARY_ENGINE): number {
  const p = PRICING_POLICY
  const netPerNode = p.revenuePerNodeBRL * (1 - p.revenueDeduction)
  const costBRL = (providerCostUSD(engine, duration) * (1 + p.retryReserve) + p.deliveryUSD) * p.fx
  return Math.ceil(costBRL / (netPerNode * (1 - p.minimumMargin)) / 5) * 5
}

/** Tempo típico de espera, para a interface avisar antes do clique. */
export function waitLabel(duration: DurationId): string {
  // Medido em 30/11/2026: 5 s a 1080p levou 4 min 46 s no Kling 4.0.
  return duration === '10' ? '5–10 min' : '3–6 min'
}
