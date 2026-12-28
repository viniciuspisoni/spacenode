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
//   • Vega 3.0    = Nano Banana Pro, o MESMO gerador do Vega clássico, no
//                   pipeline do 3.0 (leitura do print, prompt de fidelidade
//                   máxima, amostra com trava de cor, luminárias e correção de
//                   exposição). Pedido do dono em 09/12: a Muda segue no Vega
//                   pela qualidade da imagem; o 3.0 traz a precisão. Prompt
//                   base (sem a v2), como o Quasar 3.0, que é da mesma família.
//   • Quasar 3.5  = Nano Banana 3, 1 opção (base). Atrás de uma chave
//                   (quasar35FlagOn, em ./access): ligada, ele entra no lugar do
//                   Quasar 3.0 no seletor, pelo mesmo preço.
// Os motores antigos (Vega, Pulsar, Quasar, Orion) seguem no Renderizar
// clássico (/app/generate), fora deste catálogo.
//
// Preço pela régua do dono (01/12): margem bruta acima de 80% no Essence
// anual, arredondando o total para cima de 5 em 5 nodes (26,5 → 30; 23 → 25).
// Receita por node no piso Essence anual: US$ 0,02588 (docs/SPACENODE-3.0-
// RENDERIZAR.md). Mudar aqui muda página, rota e cobrança.

import type { Render3Variant } from './prompt'

// 'vega3' e não 'vega': o Nodi aceita os ids do clássico e do 3.0 na mesma
// lista (lib/nodi/v2/tools/read-tools.ts) e 'vega' tem que seguir sendo o clássico.
export type Render3EngineId = 'rigel' | 'antares' | 'altair' | 'quasar35' | 'sirius' | 'vega3'

/** Perfil de prompt do buildFidelityPrompt (o mesmo que o bench usou). */
export type Render3PromptProfile = 'orion' | 'quasar' | 'pulsar' | 'vega'

export interface Render3EngineSpec {
  id: Render3EngineId
  /** Só o nome no seletor, sem descrição: decisão do dono (02/12) para não
   *  direcionar a escolha do usuário. */
  name: string
  falEndpoint: string
  /** Valor gravado em renders.engine (migrations 20261130120000, 20261202120000,
   *  20261209120000 e 20261223120000). */
  dbEngine: 'mai27flash' | 'mai27' | 'seedream55' | 'nb21' | 'nb3' | 'nbpro'
  promptProfile: Render3PromptProfile
  /** Uma opção por variante, na ordem; cada uma é uma chamada ao fal. */
  variants: readonly Render3Variant[]
  /** Nodes cobrados pelo clique inteiro (todas as opções). */
  nodes: number
  /** Custo estimado por opção em US$ (fal, 2K), para o registro. */
  estUsdPerOption: number
  params: Record<string, unknown>
  /** Saída em 4K, quando o motor gera nativo nessa faixa. Ausente = só 2K. */
  uhd?: Render3UhdSpec
}

/** Qualidade de saída do Renderizar 3.0. 2K é o padrão de todos os motores. */
export type Render3Quality = '2k' | '4k'

export interface Render3UhdSpec {
  /** Nodes do clique em 4K. */
  nodes: number
  /** Custo estimado por opção em US$ (rota mais cara), para o preço e o registro. */
  estUsdPerOption: number
  /** Parâmetros do endpoint em 4K (os de 2K ficam em `params`). */
  params: Record<string, unknown>
  /**
   * O endpoint não tem preset de 4K e pede largura × altura (Seedream 5.5 no
   * fal: image_size só vai até auto_2K; o tamanho livre aceita até este total
   * de pixels). A rota calcula o tamanho pela proporção do print.
   */
  maxPixels?: number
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
    // fal em 02/12: US$ 0,0405 em 2K + US$ 0,012 por imagem de entrada ≈
    // US$ 0,0525 (+ leitura) → 10,3 → 15 nodes. Com amostras o custo sobe
    // US$ 0,012 cada. A rota principal é a ModelArk, mais barata.
    // ATENÇÃO (09/12): a página do fal agora diz US$ 0,0525 em 2K + 0,012 da
    // entrada = US$ 0,0645 → 12,7 → ainda 15 nodes aqui. O número NÃO foi
    // trocado porque a Planta 3.0 (lib/planta3/config) usa este estUsdPerOption
    // no preço dela; mexer nele é decisão do dono.
    nodes: nodesFor(0.0525, 1),
    estUsdPerOption: 0.0525,
    params: { image_size: 'auto_2K', output_format: 'png', num_images: 1 },
    // 4K: US$ 0,1185 + US$ 0,012 da entrada ≈ US$ 0,1305 (+ leitura) → 25,4 →
    // 30 nodes. Até 8.294.400 px (3840 × 2160), pela proporção do print.
    uhd: {
      nodes: nodesFor(0.1305, 1),
      estUsdPerOption: 0.1305,
      params: { output_format: 'png', num_images: 1 },
      maxPixels: 8_294_400,
    },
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
    // 4K (16 MP): fal US$ 0,138 por edição (página conferida em 09/12; no
    // Google direto ~US$ 0,113) + leitura → 26,9 → 30 nodes.
    uhd: {
      nodes: nodesFor(0.138, 1),
      estUsdPerOption: 0.138,
      params: { resolution: '4K', aspect_ratio: 'auto', output_format: 'png', num_images: 1 },
    },
  },
  // Avaliado às cegas em 23/12/2026, com smoke pago de 5 renders no mesmo dia.
  // NÃO travar no prompt o cinza-escuro medido no print: o SketchUp mostra a
  // face virada contra o sol a ~40% da tinta, então forro e parede brancos saem
  // #666666. A trava da #452 pintava de cinza-escuro uma parede off-white.
  quasar35: {
    id: 'quasar35',
    name: 'Quasar 3.5',
    // Google direto (Vertex) com o fal de reserva, como o Quasar 3.0. No Vertex
    // o modelo recusa seed e temperature: o image-provider não manda.
    falEndpoint: 'google/nano-banana-3/edit',
    dbEngine: 'nb3',
    promptProfile: 'pulsar',
    variants: ['base'],
    // fal (rota mais cara), por token: imagem 2K US$ 0,059 + raciocínio
    // mediano (~1.300 tokens) US$ 0,012 + entrada US$ 0,003 ≈ US$ 0,074
    // (+ leitura) → 14,5 → 15 nodes. No Vertex, US$ 0,063 medidos. Com três
    // amostras o raciocínio sobe: US$ 0,070 a 0,079 medidos no Vertex.
    nodes: nodesFor(0.074, 1),
    estUsdPerOption: 0.074,
    // 'medium' é o nível em que o motor foi avaliado (o padrão do modelo);
    // 'minimal' custa ~US$ 0,006 a menos, mas só foi visto em 3 prints.
    params: { resolution: '2K', aspect_ratio: 'auto', thinking_level: 'medium', output_format: 'png', num_images: 1 },
    // 4K (16,5 MP): fal US$ 0,133 + raciocínio e entrada US$ 0,016 ≈ US$ 0,15
    // (+ leitura) → 29,2 → 30 nodes. No Vertex, US$ 0,127 medidos.
    uhd: {
      nodes: nodesFor(0.15, 1),
      estUsdPerOption: 0.15,
      params: { resolution: '4K', aspect_ratio: 'auto', thinking_level: 'medium', output_format: 'png', num_images: 1 },
    },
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
  vega3: {
    id: 'vega3',
    name: 'Vega 3.0',
    // Vai direto no Google (Vertex, gemini-3-pro-image) com o fal de reserva,
    // igual ao Vega clássico: quem decide é o image-provider pelo endpoint
    // (IMAGE_PROVIDER_PRIMARY=gcp).
    falEndpoint: 'fal-ai/nano-banana-pro/edit',
    dbEngine: 'nbpro',
    promptProfile: 'vega',
    variants: ['base'],
    // Preço pela rota mais cara (fal, US$ 0,15 em 2K; no Vertex ~US$ 0,134)
    // + leitura ≈ US$ 0,151 → 29,2 → 30 nodes, o mesmo do Vega clássico 2K.
    nodes: nodesFor(0.15, 1),
    estUsdPerOption: 0.15,
    params: { resolution: '2K', aspect_ratio: 'auto', output_format: 'png', num_images: 1 },
    // 4K: fal cobra o dobro (US$ 0,30; no Vertex US$ 0,24) + leitura → 58,2 →
    // 60 nodes, o mesmo do Vega clássico 4K.
    uhd: {
      nodes: nodesFor(0.30, 1),
      estUsdPerOption: 0.30,
      params: { resolution: '4K', aspect_ratio: 'auto', output_format: 'png', num_images: 1 },
    },
  },
}
// Rigel 3.0 e Sirius 3.0 (MAI-Image-2.7) não têm 4K: o fal só oferece 1K e 2K
// e o tamanho livre vai até 2048 × 2048 (página conferida em 09/12). Para
// passar de 2K nesses motores, o caminho é o Ampliar 3.0 depois do render.

export const RENDER3_ENGINE_ORDER: readonly Render3EngineId[] = ['rigel', 'antares', 'altair', 'sirius', 'vega3']
export const RENDER3_DEFAULT_ENGINE: Render3EngineId = 'rigel'

/**
 * Quasar 3.0 e Quasar 3.5 dividem o mesmo lugar no seletor: só um aparece.
 * Troca um pelo outro conforme a chave, para um estilo da equipe salvo com o
 * que saiu não cair no motor padrão. Os dois têm o mesmo preço.
 */
export function render3ShownEngine(id: Render3EngineId, quasar35On: boolean): Render3EngineId {
  if (quasar35On) return id === 'altair' ? 'quasar35' : id
  return id === 'quasar35' ? 'altair' : id
}

/** Motores do seletor, na ordem da tela. A chave é lida no servidor (./access). */
export function render3EngineOrder(quasar35On: boolean): readonly Render3EngineId[] {
  return RENDER3_ENGINE_ORDER.map(id => render3ShownEngine(id, quasar35On))
}

export function isRender3EngineId(v: unknown): v is Render3EngineId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(RENDER3_ENGINES, v)
}

export function isRender3Quality(v: unknown): v is Render3Quality {
  return v === '2k' || v === '4k'
}

/** Qualidades que o motor oferece, na ordem da tela. */
export function render3Qualities(e: Render3EngineId): Render3Quality[] {
  return RENDER3_ENGINES[e].uhd ? ['2k', '4k'] : ['2k']
}

export function render3SupportsQuality(e: Render3EngineId, q: Render3Quality): boolean {
  return render3Qualities(e).includes(q)
}

/** Nodes cobrados pelo clique inteiro. */
export function render3Nodes(e: Render3EngineId, q: Render3Quality = '2k'): number {
  const spec = RENDER3_ENGINES[e]
  return q === '4k' && spec.uhd ? spec.uhd.nodes : spec.nodes
}

/** Custo estimado por opção em US$ na qualidade pedida. */
export function render3EstUsd(e: Render3EngineId, q: Render3Quality = '2k'): number {
  const spec = RENDER3_ENGINES[e]
  return q === '4k' && spec.uhd ? spec.uhd.estUsdPerOption : spec.estUsdPerOption
}

/**
 * Largura × altura para o endpoint que não tem preset de 4K: a proporção do
 * print, o maior tamanho que cabe em `maxPixels`, múltiplos de 16.
 */
export function uhdSizeFor(width: number, height: number, maxPixels: number): { width: number; height: number } {
  const ratio = width > 0 && height > 0 ? width / height : 16 / 9
  const h = Math.sqrt(maxPixels / ratio)
  const down16 = (v: number) => Math.max(16, Math.floor(v / 16) * 16)
  return { width: down16(h * ratio), height: down16(h) }
}

/** Parâmetros do endpoint na qualidade pedida. `input` = tamanho do print. */
export function render3Params(
  e: Render3EngineId, q: Render3Quality, input?: { width: number; height: number },
): Record<string, unknown> {
  const spec = RENDER3_ENGINES[e]
  if (q !== '4k' || !spec.uhd) return spec.params
  if (!spec.uhd.maxPixels) return spec.uhd.params
  const size = uhdSizeFor(input?.width ?? 0, input?.height ?? 0, spec.uhd.maxPixels)
  return { ...spec.uhd.params, image_size: size }
}

/**
 * Parte do total que cabe a cada opção (soma = total; a sobra vai para a 1ª).
 * É o que vai em renders.nodes_charged de cada linha e o que se estorna
 * quando aquela opção falha.
 */
export function render3Shares(e: Render3EngineId, q: Render3Quality = '2k'): number[] {
  const { variants } = RENDER3_ENGINES[e]
  const nodes = render3Nodes(e, q)
  const options = variants.length
  const base = Math.floor(nodes / options)
  return Array.from({ length: options }, (_, i) => base + (i === 0 ? nodes - base * options : 0))
}

/** No máximo 4 amostras (o MAI edit aceita 5 imagens: o print + 4). */
export const RENDER3_MAX_SAMPLES = 4

/** Área do bucket onde /api/render3/read hospeda o print normalizado. */
export const RENDER3_SOURCE_AREA = 'render3-source'
