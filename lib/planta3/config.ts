// Planta Humanizada 3.0 — catálogo de motores, preço e portão geométrico.
//
// Client-safe (sem sharp, sem env de servidor): a página de equipe e a rota
// leem o preço DAQUI, pela mesma função (planta3Nodes). É a regra que nasceu
// da divergência de 04/12/2026 — a tela mostrava 20 e a rota cobrava 30.
//
// Motores (teste cego de 12 plantas × 3 motores, docs/PLANTA-HUMANIZADA-3.0.md):
//   • vega       = Vega atual (Nano Banana Pro), o CONTROLE.
//   • nb21       = Nano Banana 2.1 Edit — o adaptador do Quasar 3.0 do Renderizar 3.0.
//   • seedream55 = Seedream 5.5 Edit — o adaptador do Antares 3.0 do Renderizar 3.0.
// Os três recebem a MESMA resolução (2K), o MESMO prompt e as MESMAS opções;
// só o endpoint muda. O motor padrão só é escolhido depois da avaliação cega:
// até lá o padrão é o controle.
//
// Preço pela régua do Renderizar 3.0 (lib/render3/config): margem bruta de
// 80% no Essence anual, arredondando para cima de 5 em 5 nodes. Diferença: a
// conta usa o PIOR caso do clique, com o retry do portão de tinta incluído
// (todas as tentativas no fal, a rota mais cara, e o mapa de bordas como
// imagem extra no retry). O preço final sai do teste cego, pelo custo medido
// por planta utilizável.

import { ENGINES } from '@/lib/engines'
import { RENDER3_ENGINES, RENDER3_USD_REVENUE_PER_NODE, nodesForUsd } from '@/lib/render3/config'

export type Planta3EngineId = 'vega' | 'nb21' | 'seedream55'

export type Planta3Provider = 'gcp' | 'fal' | 'ark'

export interface Planta3EngineSpec {
  id: Planta3EngineId
  /** Nome no seletor da página de equipe. */
  name: string
  role: 'controle' | 'candidato'
  falEndpoint: string
  /** Valor gravado em renders.engine (CHECK das migrations 20261130120000/20261202120000). */
  dbEngine: 'vega' | 'nb21' | 'seedream55'
  /** Parâmetros do endpoint além de prompt/image_urls. Todos em 2K e PNG. */
  params: Record<string, unknown>
  /** US$ por tentativa no fal (rota mais cara), com 1 imagem de entrada. */
  falUsdPerAttempt: number
  /** US$ por imagem de entrada além da primeira (mapa de bordas no retry). */
  falUsdPerExtraInput: number
  /** US$ por tentativa em cada provider, para o registro e o teste cego.
   *  `null` = preço não conferido: a conta usa o do fal (pior caso). */
  usdByProvider: Record<Planta3Provider, number | null>
  /** O preço do fal foi lido na página oficial (true) ou é estimativa (false). */
  priceVerified: boolean
  priceNote: string
}

export const PLANTA3_ENGINES: Record<Planta3EngineId, Planta3EngineSpec> = {
  vega: {
    id: 'vega',
    name: 'Vega (controle)',
    role: 'controle',
    falEndpoint: ENGINES.vega.falEndpoint,
    dbEngine: 'vega',
    // O Vega da Planta 2.x saía em JPEG; no 3.0 os três saem em PNG (traço fino
    // não sobrevive bem ao JPEG) para a comparação não depender do formato.
    params: { resolution: '2K', output_format: 'png', num_images: 1 },
    falUsdPerAttempt: 0.15,
    falUsdPerExtraInput: 0,
    usdByProvider: { fal: 0.15, gcp: 0.134, ark: null },
    priceVerified: true,
    priceNote: 'fal US$ 0,15 em 2K (lib/engines); Vertex US$ 0,134',
  },
  nb21: {
    id: 'nb21',
    name: RENDER3_ENGINES.altair.name,
    role: 'candidato',
    falEndpoint: RENDER3_ENGINES.altair.falEndpoint,
    dbEngine: 'nb21',
    params: RENDER3_ENGINES.altair.params,
    falUsdPerAttempt: RENDER3_ENGINES.altair.estUsdPerOption,
    falUsdPerExtraInput: 0,
    usdByProvider: { fal: RENDER3_ENGINES.altair.estUsdPerOption, gcp: 0.0504, ark: null },
    priceVerified: false,
    priceNote: 'fal ~US$ 0,062 em 2K (por token, estimativa); Google direto US$ 0,0504',
  },
  seedream55: {
    id: 'seedream55',
    name: RENDER3_ENGINES.antares.name,
    role: 'candidato',
    falEndpoint: RENDER3_ENGINES.antares.falEndpoint,
    dbEngine: 'seedream55',
    params: RENDER3_ENGINES.antares.params,
    // fal: US$ 0,0405 em 2K + US$ 0,012 por imagem de entrada (já com a 1ª).
    falUsdPerAttempt: RENDER3_ENGINES.antares.estUsdPerOption,
    falUsdPerExtraInput: 0.012,
    // ModelArk do 5.5 ainda sem tabela conferida (lib/ai/image-provider).
    usdByProvider: { fal: RENDER3_ENGINES.antares.estUsdPerOption, gcp: null, ark: null },
    priceVerified: true,
    priceNote: 'fal US$ 0,0405 em 2K + US$ 0,012 por imagem de entrada; ModelArk sem tabela',
  },
}

export const PLANTA3_ENGINE_ORDER: readonly Planta3EngineId[] = ['vega', 'nb21', 'seedream55']

/** Padrão até a avaliação cega decidir: o controle. */
export const PLANTA3_DEFAULT_ENGINE: Planta3EngineId = 'vega'

export function isPlanta3EngineId(v: unknown): v is Planta3EngineId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(PLANTA3_ENGINES, v)
}

// ── Portão geométrico (portão de tinta) ─────────────────────────────────────

/** Tentativas que o preço cobre. A env pode baixar para 1, nunca subir. */
export const PLANTA3_PRICED_ATTEMPTS = 2
/** Limite do ink score (lib/ai/fidelity/ink-score). Calibrado em fixtures
 *  sintéticas (22/09); o teste cego mede a concordância com o olho humano. */
export const PLANTA3_DEFAULT_MIN_INK_SCORE = 0.55

// ── Preço ───────────────────────────────────────────────────────────────────

/** US$ de uma tentativa. A partir da 2ª entra o mapa de bordas como imagem extra.
 *  Provider sem preço conferido cai no do fal (dado desconhecido não vira zero). */
export function planta3AttemptUsd(e: Planta3EngineId, attempt: number, provider: Planta3Provider = 'fal'): number {
  const spec = PLANTA3_ENGINES[e]
  const base = spec.usdByProvider[provider] ?? spec.falUsdPerAttempt
  return base + (attempt >= 2 ? spec.falUsdPerExtraInput : 0)
}

/** Pior caso do clique: todas as tentativas cobertas, todas no fal. */
export function planta3WorstCaseUsd(e: Planta3EngineId): number {
  let usd = 0
  for (let a = 1; a <= PLANTA3_PRICED_ATTEMPTS; a++) usd += planta3AttemptUsd(e, a)
  return usd
}

/** Nodes cobrados por clique — a ÚNICA fonte da tela e do débito. */
export function planta3Nodes(e: Planta3EngineId): number {
  return nodesForUsd(planta3WorstCaseUsd(e))
}

/** Margem bruta no Essence anual para um custo (US$) e um preço em nodes. */
export function planta3Margin(nodes: number, usd: number): number {
  const revenue = nodes * RENDER3_USD_REVENUE_PER_NODE
  return revenue > 0 ? 1 - usd / revenue : -1
}
