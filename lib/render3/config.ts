// Renderizar 3.0 — catálogo de qualidade, preço e acesso.
//
// Dois motores, vindos do bench (tests/bench3, rótulos do dono 27–30/11/2026):
//   • Padrão  = MAI-Image-2.7 Flash, 2 opções por clique (prompt base + v2).
//               Com as duas juntas todo print teve ao menos 1 render entregável.
//   • Máxima  = MAI-Image-2.7, 1 opção. Líder do bench (9/10 com luz corrigida).
//
// Preço pela régua do dono (01/12): margem bruta acima de 80% no Essence
// anual, arredondando o total para cima de 5 em 5 nodes (26,5 → 30; 23 → 25).
// Receita por node no piso Essence anual: US$ 0,02588 (docs/SPACENODE-3.0-
// RENDERIZAR.md). Mudar aqui muda página, rota e cobrança.

export type Render3Quality = 'padrao' | 'maxima'

export interface Render3QualitySpec {
  id: Render3Quality
  name: string
  description: string
  falEndpoint: string
  /** Valor gravado em renders.engine (migration 20261130120000). */
  engine: 'mai27flash' | 'mai27'
  /** Opções geradas por clique (cada uma é uma chamada ao fal). */
  options: 1 | 2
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

export const RENDER3_QUALITIES: Record<Render3Quality, Render3QualitySpec> = {
  padrao: {
    id: 'padrao',
    name: 'Padrão',
    description: 'Duas opções para você escolher',
    falEndpoint: 'microsoft/mai-image-2.7/flash/edit',
    engine: 'mai27flash',
    options: 2,
    // 2 × US$ 0,045 + leitura ≈ US$ 0,091 → 17,6 → 20 nodes no total.
    nodes: nodesFor(0.045, 2),
    estUsdPerOption: 0.045,
    params: { resolution: '2K', output_format: 'png' },
  },
  maxima: {
    id: 'maxima',
    name: 'Máxima',
    description: 'Uma opção com o motor mais fiel',
    falEndpoint: 'microsoft/mai-image-2.7/edit',
    engine: 'mai27',
    options: 1,
    // US$ 0,15 + leitura ≈ US$ 0,151 → 29,2 → 30 nodes.
    nodes: nodesFor(0.15, 1),
    estUsdPerOption: 0.15,
    params: { resolution: '2K', output_format: 'png' },
  },
}

export const RENDER3_QUALITY_ORDER: readonly Render3Quality[] = ['padrao', 'maxima']

export function isRender3Quality(v: unknown): v is Render3Quality {
  return typeof v === 'string' && v in RENDER3_QUALITIES
}

/** Nodes cobrados pelo clique inteiro. */
export function render3Nodes(q: Render3Quality): number {
  return RENDER3_QUALITIES[q].nodes
}

/**
 * Parte do total que cabe a cada opção (soma = total; a sobra vai para a 1ª).
 * É o que vai em renders.nodes_charged de cada linha e o que se estorna
 * quando aquela opção falha.
 */
export function render3Shares(q: Render3Quality): number[] {
  const { nodes, options } = RENDER3_QUALITIES[q]
  const base = Math.floor(nodes / options)
  return Array.from({ length: options }, (_, i) => base + (i === 0 ? nodes - base * options : 0))
}

/** No máximo 4 amostras (o MAI edit aceita 5 imagens: o print + 4). */
export const RENDER3_MAX_SAMPLES = 4

/** Área do bucket onde /api/render3/read hospeda o print normalizado. */
export const RENDER3_SOURCE_AREA = 'render3-source'
