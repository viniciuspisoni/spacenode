// ── Engines: Vega · Pulsar · Quasar ──────────────────────────────────────────
//
// Fonte de verdade da arquitetura de geração — endpoints da Fal.ai, resoluções
// suportadas por engine, e a tabela de custos em nodes (engine × resolução).
//
// Quando precisar mudar custo, adicionar engine, ou liberar uma resolução,
// edita só este arquivo. UI, API e migrations leem daqui.
//
// Preços (02/12/2026) pela régua do dono: margem bruta acima de 80% no
// Essence anual (US$ 0,02588 de receita por node → custo máximo de
// US$ 0,005176/node), arredondando para cima de 5 em 5. Custo de UMA
// tentativa na rota mais cara (fal); o retry de fidelidade não entra.
// Estes são os motores clássicos; os do 3.0 ficam em lib/render3/config.

export type EngineId   = 'vega' | 'quasar' | 'pulsar'
export type Resolution = 'hd' | '2k' | '4k'

export interface EngineConfig {
  id:          EngineId
  name:        string
  tagline:     string                              // texto curto pro card
  description: string                              // tooltip / detalhe
  falEndpoint: string
  resolutions: Resolution[]                        // ordem de exibição
  nodes:       Partial<Record<Resolution, number>> // custo por resolução
}

export const ENGINES: Record<EngineId, EngineConfig> = {
  vega: {
    id:          'vega',
    name:        'Vega',
    tagline:     'Premium',
    description: 'Entrega final. Maior aderência ao projeto; a edição mantém o que não foi pedido.',
    falEndpoint: 'fal-ai/nano-banana-pro/edit',
    resolutions: ['2k', '4k'],
    // fal: US$ 0,15 (2K) → 29 → 30; US$ 0,30 (4K) → 58 → 60. Eram 20/40.
    nodes:       { '2k': 30, '4k': 60 },
  },
  pulsar: {
    id:          'pulsar',
    name:        'Pulsar',
    tagline:     'Rápido',
    description: 'Iteração e volume. Exploração rápida em alta velocidade.',
    falEndpoint: 'fal-ai/nano-banana-2/edit',
    resolutions: ['hd', '2k', '4k'],
    // fal: US$ 0,067 (1K) → 13 → 15; US$ 0,12 (2K) → 23 → 25;
    // US$ 0,168 (4K) → 32,5 → 35. Eram 10/15/25.
    nodes:       { 'hd': 15, '2k': 25, '4k': 35 },
  },
  quasar: {
    id:          'quasar',
    name:        'Quasar',
    tagline:     'Especial · ~2 min',
    // A descrição é o que o usuário lê pra escolher (folha "Saída" no web e
    // no plugin). "Tipografia, multi-referência e diversificação de provedor"
    // era o motivo de ele ter entrado no catálogo — não ajuda ninguém a
    // decidir, ainda mais sendo o motor PADRÃO.
    description: 'Padrão da casa: acabamento e fidelidade em equilíbrio. Leva cerca de 2 minutos.',
    // Seedream 5.0 Pro Edit (ByteDance via fal.ai) — padrão desde 2026-09-05,
    // substituiu o GPT Image 2 ('openai/gpt-image-2/edit') após teste em prod.
    // Só FAL (sem mapeamento GCP). Schema conferido em 2026-09-04: prompt,
    // image_urls, image_size, num_images, output_format, sync_mode,
    // enable_safety_checker. Sem seed/quality/aspect_ratio.
    // Sem 4K: o endpoint Pro da fal tem teto de 2048×2048 (pedido explícito de
    // 4096×4096 volta em 2048×2048 — medido em 2026-09-05), por isso o Quasar
    // só oferece 2K.
    falEndpoint: 'bytedance/seedream/v5/pro/edit',
    resolutions: ['2k'],
    // 28 → 20 em 2026-09-10, quando o Quasar virou o motor padrão. O custo
    // de origem caiu junto: a rota direta na ModelArk (SEEDREAM_ROUTE=ark,
    // em prod desde 06/09) é ~2× mais barata que a fal, que era a base do 28.
    // A 20 ele empata com o Vega 2K — o "Especial" deixou de custar mais que
    // o premium, o que é a consequência de ser o padrão.
    // 02/12: segue 20 — na ModelArk (rota principal) a faixa cheia custa
    // US$ 0,092 → 17,8 → 20 a 80%.
    nodes:       { '2k': 20 },
  },
}

// ── Defaults / ordem de exibição ─────────────────────────────────────────────

export const ENGINE_ORDER:       EngineId[]  = ['vega', 'pulsar', 'quasar']
// Quasar (Seedream 5.0 Pro Edit) é o padrão desde 2026-09-09, inclusive
// para contas gratuitas. O custo de cada geração é mostrado antes do débito.
// A resolução padrão não muda: 2K é a ÚNICA que o Quasar oferece (teto de
// 2048×2048 no endpoint Pro da fal), então a combinação já nasce válida.
export const DEFAULT_ENGINE:     EngineId    = 'quasar'
export const DEFAULT_RESOLUTION: Resolution  = '2k'

// ── Helpers ──────────────────────────────────────────────────────────────────

export function isValidCombination(engine: EngineId, resolution: Resolution): boolean {
  const config = ENGINES[engine]
  if (!config) return false
  return config.resolutions.includes(resolution)
}

export function getNodesCost(engine: EngineId, resolution: Resolution): number {
  const config = ENGINES[engine]
  if (!config) throw new Error(`Engine inválida: ${engine}`)
  const cost = config.nodes[resolution]
  if (cost === undefined) {
    throw new Error(`Resolução ${resolution} não disponível na engine ${engine}`)
  }
  return cost
}

export function getFalEndpoint(engine: EngineId): string {
  const config = ENGINES[engine]
  if (!config) throw new Error(`Engine inválida: ${engine}`)
  return config.falEndpoint
}

export function isEngineId(value: unknown): value is EngineId {
  return value === 'vega' || value === 'quasar' || value === 'pulsar'
}

export function isResolution(value: unknown): value is Resolution {
  return value === 'hd' || value === '2k' || value === '4k'
}
