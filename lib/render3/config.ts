// Renderizar 3.0 — catálogo de motores, preço e acesso.
//
// Quatro motores com nome de estrela + "3.0" (decisão do dono, 02/12/2026),
// todos vindos do bench (tests/bench3, rótulos do dono 27/11–02/12, luz
// corrigida, 10 prints rotulados):
//   • Rigel 3.0   = MAI-Image-2.7 Flash, 1 opção (v2). Era base + v2 até
//                   03/12; o dono cortou para uma imagem só, pelo custo. No A/B
//                   cego (data/ab-v2) a v2 passou em 8/10 e a base em 6/10.
//   • Antares 3.0 = Seedream 5.5, 1 opção (base). 9/10.
//   • Quasar 3.0  = Nano Banana 2.1, 1 opção (base). Bench: base 8/10, v2 9/10,
//                   mas o dono preferiu a base 7×3; no 1º teste logado (03/12)
//                   a v2 mudou enquadramento e objeto → base desde 03/12.
//   • Sirius 3.0  = MAI-Image-2.7, 1 opção. Líder do bench (9/10).
// Os motores antigos (Vega, Pulsar, Quasar, Orion) seguem no Renderizar
// clássico (/app/generate), fora deste catálogo.
//
// Preço pela régua do dono (01/12): margem bruta acima de 80% no Essence
// anual, arredondando o total para cima de 5 em 5 nodes (26,5 → 30; 23 → 25).
// Receita por node no piso Essence anual: US$ 0,02588 (docs/SPACENODE-3.0-
// RENDERIZAR.md). Mudar aqui muda página, rota e cobrança.

import type { Render3Variant } from './prompt'

export type Render3EngineId = 'rigel' | 'antares' | 'altair' | 'sirius'

/** Perfil de prompt do buildFidelityPrompt (o mesmo que o bench usou). */
export type Render3PromptProfile = 'orion' | 'quasar' | 'pulsar'

export interface Render3EngineSpec {
  id: Render3EngineId
  /** Só o nome no seletor, sem descrição: decisão do dono (02/12) para não
   *  direcionar a escolha do usuário. */
  name: string
  falEndpoint: string
  /** Valor gravado em renders.engine (migrations 20261130120000 e 20261202120000). */
  dbEngine: 'mai27flash' | 'mai27' | 'seedream55' | 'nb21'
  promptProfile: Render3PromptProfile
  /** Uma opção por variante, na ordem; cada uma é uma chamada ao fal. */
  variants: readonly Render3Variant[]
  /** Nodes cobrados pelo clique inteiro (todas as opções). */
  nodes: number
  /** Custo estimado por opção em US$ (fal, 2K), para o registro. */
  estUsdPerOption: number
  params: Record<string, unknown>
}

/** Receita por node no piso do Essence anual (US$). */
export const RENDER3_USD_REVENUE_PER_NODE = 0.02588
/** Margem bruta mínima do Renderizar 3.0. */
export const RENDER3_MIN_MARGIN = 0.8
/** Teto de custo por node para a margem mínima (US$ 0,005176). */
export const RENDER3_USD_PER_NODE_CAP = RENDER3_USD_REVENUE_PER_NODE * (1 - RENDER3_MIN_MARGIN)
/** Custo da leitura (briefing do print) por clique, em US$. */
export const RENDER3_READ_USD = 0.001

/** Nodes para um custo: o mínimo que fecha a margem, de 5 em 5 para cima. */
export function nodesForUsd(usd: number): number {
  return Math.ceil(usd / RENDER3_USD_PER_NODE_CAP / 5) * 5
}

function nodesFor(estUsdPerOption: number, options: number): number {
  return nodesForUsd(estUsdPerOption * options + RENDER3_READ_USD)
}

const MAI_PARAMS = { resolution: '2K', output_format: 'png' }

export const RENDER3_ENGINES: Record<Render3EngineId, Render3EngineSpec> = {
  rigel: {
    id: 'rigel',
    name: 'Rigel 3.0',
    falEndpoint: 'microsoft/mai-image-2.7/flash/edit',
    dbEngine: 'mai27flash',
    promptProfile: 'orion',
    // Só a v2 (sem arestas do SketchUp, luz natural contida, nada de objeto
    // novo): no A/B cego do dono, 8/10 aprovados contra 6/10 da base, e
    // preferida em 5 prints contra 4 (1 empate). Ver tests/bench3/data/ab-v2.
    variants: ['v2'],
    // US$ 0,045 + leitura ≈ US$ 0,046 → 8,9 → 10 nodes.
    nodes: nodesFor(0.045, 1),
    estUsdPerOption: 0.045,
    params: MAI_PARAMS,
  },
  antares: {
    id: 'antares',
    name: 'Antares 3.0',
    falEndpoint: 'bytedance/seedream/v5.5/edit',
    dbEngine: 'seedream55',
    promptProfile: 'quasar',
    variants: ['base'],
    // fal: US$ 0,0405 em 2K + US$ 0,012 por imagem de entrada ≈ US$ 0,0525
    // (+ leitura) → 10,3 → 15 nodes. Com amostras o custo sobe US$ 0,012 cada.
    nodes: nodesFor(0.0525, 1),
    estUsdPerOption: 0.0525,
    params: { image_size: 'auto_2K', output_format: 'png', num_images: 1 },
  },
  // Chamado de Altair 3.0 até 03/12, quando o dono trocou para Quasar 3.0.
  // O id interno segue 'altair': está gravado em renders.config_snapshot.engine3.
  altair: {
    id: 'altair',
    name: 'Quasar 3.0',
    falEndpoint: 'google/nano-banana-2.1/edit',
    dbEngine: 'nb21',
    promptProfile: 'pulsar',
    variants: ['base'],
    // fal: ~US$ 0,062 em 2K (+ leitura) → 12,2 → 15 nodes.
    nodes: nodesFor(0.062, 1),
    estUsdPerOption: 0.062,
    params: { resolution: '2K', aspect_ratio: 'auto', output_format: 'png', num_images: 1 },
  },
  sirius: {
    id: 'sirius',
    name: 'Sirius 3.0',
    falEndpoint: 'microsoft/mai-image-2.7/edit',
    dbEngine: 'mai27',
    promptProfile: 'orion',
    variants: ['base'],
    // US$ 0,15 + leitura ≈ US$ 0,151 → 29,2 → 30 nodes.
    nodes: nodesFor(0.15, 1),
    estUsdPerOption: 0.15,
    params: MAI_PARAMS,
  },
}

export const RENDER3_ENGINE_ORDER: readonly Render3EngineId[] = ['rigel', 'antares', 'altair', 'sirius']
export const RENDER3_DEFAULT_ENGINE: Render3EngineId = 'rigel'

export function isRender3EngineId(v: unknown): v is Render3EngineId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(RENDER3_ENGINES, v)
}

/** Nodes cobrados pelo clique inteiro. */
export function render3Nodes(e: Render3EngineId): number {
  return RENDER3_ENGINES[e].nodes
}

/**
 * Parte do total que cabe a cada opção (soma = total; a sobra vai para a 1ª).
 * É o que vai em renders.nodes_charged de cada linha e o que se estorna
 * quando aquela opção falha.
 */
export function render3Shares(e: Render3EngineId): number[] {
  const { nodes, variants } = RENDER3_ENGINES[e]
  const options = variants.length
  const base = Math.floor(nodes / options)
  return Array.from({ length: options }, (_, i) => base + (i === 0 ? nodes - base * options : 0))
}

/** No máximo 4 amostras (o MAI edit aceita 5 imagens: o print + 4). */
export const RENDER3_MAX_SAMPLES = 4

/** Área do bucket onde /api/render3/read hospeda o print normalizado. */
export const RENDER3_SOURCE_AREA = 'render3-source'
