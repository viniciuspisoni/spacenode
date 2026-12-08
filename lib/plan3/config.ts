// Planta Humanizada 3.0 · motor e preço. SERVER-ONLY (endpoint e custo em
// US$ não vão para o navegador: a página passa só os nodes). O vocabulário que
// a tela usa mora em ./vocab.
//
// O que muda em relação à Planta clássica (lib/apresentar, Vega 2K, 30 nodes):
//   • a planta é LIDA antes de cobrar (lib/plan3/read): tipo de projeto,
//     ambientes com nome e posição, se já traz os nomes impressos. Sai o
//     formulário de tipo/estilo/nível/seis interruptores;
//   • o modelo de imagem NÃO escreve texto: os nomes dos ambientes são
//     desenhados por nós, em vetor, nas posições lidas (lib/plan3/labels).
//     Tipografia era o único motivo para rodar no motor caro;
//   • o motor é escolhido por fidelidade ao traço, no bench
//     (tests/bench3/planta), com a régua do 3.0: margem bruta acima de 80% no
//     Essence anual, de 5 em 5 nodes (nodesForUsd, lib/render3/config).
//
// MOTOR PROVISÓRIO: até o dono rotular o bench, o padrão é o Seedream 5.5
// (Antares 3.0), o motor do Renderizar 3.0 que ele achou "mais preciso" e que
// roda direto na ModelArk. PLAN3_ENGINE troca o motor sem mexer no código.

import { nodesForUsd } from '@/lib/render3/config'

export type Plan3EngineId = 'antares' | 'altair' | 'rigel' | 'sirius'

export interface Plan3EngineSpec {
  id: Plan3EngineId
  name: string
  falEndpoint: string
  /** Valor gravado em renders.engine (migrations 20261130120000 e 20261202120000). */
  dbEngine: 'seedream55' | 'nb21' | 'mai27flash' | 'mai27'
  /** Custo estimado por imagem em US$ (preço do fal em 2K, a referência da régua). */
  estUsd: number
  params: Record<string, unknown>
}

/** Leitura da planta (Gemini Flash, ~2 mil tokens de saída) por clique, em US$. */
export const PLAN3_READ_USD = 0.002

const MAI_PARAMS = { resolution: '2K', output_format: 'png' }

// Os candidatos são os motores do Renderizar 3.0, com os mesmos nomes.
export const PLAN3_ENGINES: Record<Plan3EngineId, Plan3EngineSpec> = {
  antares: {
    id: 'antares',
    name: 'Antares 3.0',
    falEndpoint: 'bytedance/seedream/v5.5/edit',
    dbEngine: 'seedream55',
    // fal: US$ 0,0405 em 2K + US$ 0,012 pela imagem de entrada. Na ModelArk
    // sai mais barato; a diferença vira margem (decisão do dono, 03/12).
    estUsd: 0.0525,
    params: { image_size: 'auto_2K', output_format: 'png', num_images: 1 },
  },
  altair: {
    // "Quasar 3.0" no Renderizar desde 03/12; o id interno segue altair.
    id: 'altair',
    name: 'Quasar 3.0',
    falEndpoint: 'google/nano-banana-2.1/edit',
    dbEngine: 'nb21',
    estUsd: 0.062,
    params: { resolution: '2K', aspect_ratio: 'auto', output_format: 'png', num_images: 1 },
  },
  rigel: {
    id: 'rigel',
    name: 'Rigel 3.0',
    falEndpoint: 'microsoft/mai-image-2.7/flash/edit',
    dbEngine: 'mai27flash',
    estUsd: 0.045,
    params: MAI_PARAMS,
  },
  sirius: {
    id: 'sirius',
    name: 'Sirius 3.0',
    falEndpoint: 'microsoft/mai-image-2.7/edit',
    dbEngine: 'mai27',
    estUsd: 0.15,
    params: MAI_PARAMS,
  },
}

export function isPlan3EngineId(v: unknown): v is Plan3EngineId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(PLAN3_ENGINES, v)
}

/** Motor provisório até o bench. */
export const PLAN3_DEFAULT_ENGINE: Plan3EngineId = 'antares'

/** O motor em uso. PLAN3_ENGINE troca sem deploy de código; valor inválido é ignorado. */
export function plan3Engine(): Plan3EngineSpec {
  const fromEnv = process.env.PLAN3_ENGINE?.trim()
  return PLAN3_ENGINES[isPlan3EngineId(fromEnv) ? fromEnv : PLAN3_DEFAULT_ENGINE]
}

/** Nodes do clique: imagem + leitura, pela régua do 3.0 (>80%, de 5 em 5). */
export function plan3Nodes(engine: Plan3EngineSpec = plan3Engine()): number {
  return nodesForUsd(engine.estUsd + PLAN3_READ_USD)
}

/** Área do bucket onde /api/plan3/read hospeda a planta preparada. */
export const PLAN3_SOURCE_AREA = 'plan3-source'
/** Lado maior da planta preparada. O motor devolve 2K; acima disso o traço só
 *  pesa no upload sem chegar ao resultado. */
export const PLAN3_SOURCE_MAX_SIDE = 2560
/** Diferença de proporção que ainda esticamos para os nomes caírem no lugar.
 *  Acima disso o motor recortou ou pôs margem: os nomes ficam desligados. */
export const PLAN3_ASPECT_STRETCH_MAX = 0.03
