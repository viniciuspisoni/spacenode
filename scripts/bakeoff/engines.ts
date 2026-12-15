// scripts/bakeoff/engines.ts
//
// Os sete motores do bake-off (spec §2). Fonte única do que cada um recebe:
// modelo, rota, perfil de prompt e parâmetros. Mudar aqui muda a rodada.
//
// Os cinco que já rodam em produção passam pela MESMA camada de fornecedor
// (lib/ai/image-provider), com os parâmetros que a produção usa. Só os dois
// novos têm adaptador próprio, dentro do harness (scripts/bakeoff/adapters).
//
// Custo estimado (`estUsd`): usado para RESERVAR orçamento antes da chamada e
// como valor de registro quando o fornecedor não informa o uso. Origem de
// cada número ao lado.

import type { RenderEngineId } from '@/lib/orion/config'
import type { Route } from './lib/env'

export type BakeoffEngineId = 'vega' | 'quasar' | 'nb3' | 'nb21' | 'seedream55' | 'mai27' | 'gpt26'

export interface EngineSpec {
  id: BakeoffEngineId
  role: 'baseline' | 'candidate'
  label: string
  /** Modelo real esperado na resposta do fornecedor. */
  model: string
  route: Route
  /** Perfil do construtor de prompt de produção (render-model-fidelity-v1). */
  promptProfile: RenderEngineId
  adapter: 'provider' | 'vertex-model-override' | 'openai-images'
  /** Endpoint fal que identifica o motor na camada de fornecedor. */
  falEndpoint?: string
  /** Família Gemini: recebe o print num canvas de proporção suportada (margem
   *  cinza temporária, recortada depois), como o Vega clássico de produção. */
  frame: boolean
  /** O motor aceita seed fixa nesta rota. */
  seed: boolean
  /** Máximo de imagens de entrada (print + amostras + mapa de bordas). */
  maxImages: number
  estUsd: number
  timeoutMs: number
}

export const ENGINES: Record<BakeoffEngineId, EngineSpec> = {
  vega: {
    id: 'vega', role: 'baseline', label: 'Vega (Nano Banana Pro)',
    model: 'gemini-3-pro-image', route: 'vertex', promptProfile: 'vega',
    adapter: 'provider', falEndpoint: 'fal-ai/nano-banana-pro/edit',
    frame: true, seed: true, maxImages: 14,
    estUsd: 0.15,   // api_cost_events 60 dias: média US$ 0,142
    timeoutMs: 180_000,
  },
  quasar: {
    id: 'quasar', role: 'baseline', label: 'Quasar (Seedream 5.0 Pro)',
    model: 'dola-seedream-5-0-pro-260628', route: 'ark', promptProfile: 'quasar',
    adapter: 'provider', falEndpoint: 'bytedance/seedream/v5/pro/edit',
    frame: false, seed: false, maxImages: 10,
    estUsd: 0.092,  // faixa cheia na ModelArk (lib/engines); média medida US$ 0,049
    timeoutMs: 300_000,
  },
  nb3: {
    id: 'nb3', role: 'candidate', label: 'Nano Banana 3',
    model: 'gemini-nano-banana-3', route: 'vertex',
    // Linha Flash (sucessor do NB 2 / 2.1, que usam o perfil gemini-flash no 3.0).
    // Se o NB 3 se mostrar da linha Pro, trocar para 'vega' e rodar de novo.
    promptProfile: 'pulsar',
    adapter: 'vertex-model-override', falEndpoint: 'google/nano-banana-2.1/edit',
    frame: true, seed: true, maxImages: 14,
    estUsd: 0.15,   // sem tarifa na tabela do projeto: reserva no teto do Vega
    timeoutMs: 180_000,
  },
  nb21: {
    id: 'nb21', role: 'candidate', label: 'Nano Banana 2.1',
    model: 'gemini-nano-banana-2.1', route: 'vertex', promptProfile: 'pulsar',
    adapter: 'provider', falEndpoint: 'google/nano-banana-2.1/edit',
    frame: true, seed: true, maxImages: 14,
    estUsd: 0.07,   // lib/render3/config (altair): ~US$ 0,062 em 2K
    timeoutMs: 150_000,
  },
  seedream55: {
    id: 'seedream55', role: 'candidate', label: 'Seedream 5.5',
    model: 'dola-seedream-5-5-261028', route: 'ark', promptProfile: 'quasar',
    adapter: 'provider', falEndpoint: 'bytedance/seedream/v5.5/edit',
    frame: false, seed: false, maxImages: 10,
    estUsd: 0.065,  // api_cost_events 60 dias: média US$ 0,061
    timeoutMs: 180_000,
  },
  mai27: {
    id: 'mai27', role: 'candidate', label: 'MAI Image 2.7',
    model: 'microsoft/mai-image-2.7/edit', route: 'fal', promptProfile: 'orion',
    adapter: 'provider', falEndpoint: 'microsoft/mai-image-2.7/edit',
    // O MAI edit aceita 5 imagens: o print + 4 (lib/render3/config).
    frame: false, seed: false, maxImages: 5,
    estUsd: 0.15,   // lib/render3/config (sirius)
    timeoutMs: 150_000,
  },
  gpt26: {
    id: 'gpt26', role: 'candidate', label: 'GPT Image 2.6 Sunburst',
    model: 'gpt-image-2.6-sunburst', route: 'openai', promptProfile: 'orion',
    adapter: 'openai-images',
    frame: false, seed: false, maxImages: 16,
    estUsd: 0.10,   // piloto Orion (2.5, mesma tarifa por token): US$ 0,04–0,09 em 2K
    timeoutMs: 240_000,
  },
}

export const ENGINE_ORDER: BakeoffEngineId[] = ['vega', 'quasar', 'nb3', 'nb21', 'seedream55', 'mai27', 'gpt26']

export function isEngineId(v: string): v is BakeoffEngineId {
  return Object.prototype.hasOwnProperty.call(ENGINES, v)
}

/** Seeds fixas da spec §4.1 (as mesmas para todos onde o motor aceita). */
export const SEEDS = [1_512_026, 2_612_026] as const

/** Custo de registro de uma auditoria semântica (visão, 2 imagens + JSON):
 *  estimativa conservadora — a camada do Gemini não devolve o uso aqui. */
export const AUDIT_EST_USD = 0.01
