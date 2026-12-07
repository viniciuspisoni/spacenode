// Editar 3.0 — tipos de pedido, motor de cada um e preço.
//
// Tudo veio do bench (tests/bench3/editar, docs/SPACENODE-3.0-EDITAR.md):
//   • piso, tapete, revestimento → Seedream 5.5 pela BytePlus direto, 1 opção
//     (6/6 na rodada 3; mesma qualidade da fal por ~metade do custo)
//   • pintura lisa de parede/teto/rodapé → recolor, sem IA (4/5, grátis)
//   • móvel, marcenaria, inserir → MAI-Image-2.7 Flash, 2 opções
//   • remover → MAI-Image-2.7 Flash, 2 opções (o Bria Eraser apagava os vizinhos
//     dentro do retângulo: carrinho, prateleira, puxadores; saiu em 07/12)
//   • aplicar amostra → FLUX.2 Pro (3/3; o FLUX.2 [dev] reprovou)
//   • luz no ambiente → MAI-Image-2.7 Flash na imagem inteira, 1 opção
//   • só exposição → curva tonal, sem IA
//
// Preço pela régua do Renderizar 3.0 (dono, 01/12): margem acima de 80% no
// Essence anual, de 5 em 5 nodes. Tabela fechada pelo dono em 02/12:
// 0 / 10 / 10 / 10 / 10 / 10 / 15. O teste em lib/edit3 confere os números.

import { nodesForUsd } from '@/lib/render3/config'

export type Edit3Kind = 'pintura' | 'exposicao' | 'movel' | 'inserir' | 'luz' | 'remover' | 'piso' | 'amostra'

export type Edit3Engine = 'recolor' | 'tonal' | 'flash' | 'flashGlobal' | 'bria' | 'seedreamArk' | 'flux2pro'

/** Onde o motor trabalha: recorte com máscara, imagem inteira, ou só pixel. */
export type Edit3Mode = 'local' | 'global' | 'free'

export interface Edit3KindSpec {
  kind: Edit3Kind
  /** Nome curto na interface. */
  label: string
  engine: Edit3Engine
  /** Motor do "Tentar de novo". */
  retryEngine: Edit3Engine
  mode: Edit3Mode
  /** Opções por clique. */
  options: number
  /** Precisa de seleção (máscara). */
  needsMask: boolean
  /** Custo estimado do clique inteiro, em US$, com leitura e seleção. */
  estUsd: number
  /** Nodes do clique. */
  nodes: number
  /** Valor gravado em edit_v3_jobs.action_type (CHECK da tabela). */
  actionType: 'remove' | 'swap_material' | 'insert_element' | 'refine_area' | 'replace_object'
}

/** Leitura do pedido (Gemini Flash) + SAM 3, por clique. */
export const EDIT3_READ_USD = 0.001
export const EDIT3_SELECT_USD = 0.005

const local = EDIT3_READ_USD + EDIT3_SELECT_USD

function spec(s: Omit<Edit3KindSpec, 'nodes'>): Edit3KindSpec {
  return { ...s, nodes: s.estUsd > 0 ? nodesForUsd(s.estUsd) : 0 }
}

export const EDIT3_KINDS: Record<Edit3Kind, Edit3KindSpec> = {
  pintura: spec({
    kind: 'pintura', label: 'Pintura', engine: 'recolor', retryEngine: 'flash', mode: 'free',
    options: 1, needsMask: true, estUsd: 0, actionType: 'refine_area',
  }),
  exposicao: spec({
    kind: 'exposicao', label: 'Exposição', engine: 'tonal', retryEngine: 'tonal', mode: 'free',
    options: 1, needsMask: false, estUsd: 0, actionType: 'refine_area',
  }),
  movel: spec({
    // 2 × Flash 1 MP (US$ 0,0135) + leitura + seleção ≈ US$ 0,033 → 10.
    kind: 'movel', label: 'Móvel e marcenaria', engine: 'flash', retryEngine: 'flash', mode: 'local',
    options: 2, needsMask: true, estUsd: 2 * 0.0135 + local, actionType: 'swap_material',
  }),
  inserir: spec({
    kind: 'inserir', label: 'Inserir', engine: 'flash', retryEngine: 'flash', mode: 'local',
    options: 2, needsMask: true, estUsd: 2 * 0.0135 + local, actionType: 'insert_element',
  }),
  luz: spec({
    // Flash em 2K na imagem inteira (~US$ 0,045) + leitura → 10.
    kind: 'luz', label: 'Luz', engine: 'flashGlobal', retryEngine: 'flashGlobal', mode: 'global',
    options: 1, needsMask: false, estUsd: 0.045 + EDIT3_READ_USD, actionType: 'refine_area',
  }),
  remover: spec({
    // 2 × Flash (US$ 0,0135) + leitura + seleção ≈ US$ 0,033 → 10. Era o Bria
    // (US$ 0,04, 1 opção), que apagava o que estava em volta no retângulo e
    // inventava nicho; o Flash tirou só o objeto pedido nos 5 casos do bench.
    kind: 'remover', label: 'Remover', engine: 'flash', retryEngine: 'flash', mode: 'local',
    options: 2, needsMask: true, estUsd: 2 * 0.0135 + local, actionType: 'remove',
  }),
  piso: spec({
    // BytePlus ~US$ 0,02 + US$ 0,008 por entrada (preço de revendedor; conferir
    // no faturamento da ModelArk) + leitura + seleção ≈ US$ 0,034 → 10.
    kind: 'piso', label: 'Piso e revestimento', engine: 'seedreamArk', retryEngine: 'seedreamArk', mode: 'local',
    options: 1, needsMask: true, estUsd: 0.028 + local, actionType: 'swap_material',
  }),
  amostra: spec({
    // FLUX.2 Pro: US$ 0,03 no 1º MP + US$ 0,015 por MP de entrada (recorte + amostra) ≈ US$ 0,06 → 15.
    kind: 'amostra', label: 'Aplicar amostra', engine: 'flux2pro', retryEngine: 'flux2pro', mode: 'local',
    options: 1, needsMask: true, estUsd: 0.06 + local, actionType: 'replace_object',
  }),
}

export function isEdit3Kind(v: unknown): v is Edit3Kind {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(EDIT3_KINDS, v)
}

/**
 * Tipos desligados: o pedido é lido (grátis) e recusado antes de cobrar.
 * Inserir ficou desligado em 07/12 (o Flash devolvia a imagem sem o objeto) e
 * voltou no mesmo dia com recorte justo, prompt novo e recusa com estorno
 * quando nada é desenhado (6/6 vasos nos casos que falhavam).
 */
export const EDIT3_KINDS_OFF: ReadonlySet<Edit3Kind> = new Set<Edit3Kind>()
export const EDIT3_OFF_MESSAGE = 'Colocar objetos novos na imagem ainda não está disponível no Editar 3.0. Em breve.'

/** Nodes do clique; o "Tentar de novo" custa o mesmo que o pedido. */
export function edit3Nodes(kind: Edit3Kind): number {
  return EDIT3_KINDS[kind].nodes
}

/** Parte de cada opção (soma = total; a sobra vai para a 1ª). */
/**
 * Áreas separadas (duas cadeiras) vão cada uma no seu recorte. Só no Móvel com
 * o Flash: a US$ 0,0135 por área, 3 áreas + leitura e seleção ≈ US$ 0,047,
 * dentro da margem de 80% dos 10 nodes. Nos motores mais caros (Seedream, Bria,
 * FLUX.2) a seleção segue num recorte só.
 */
export const EDIT3_MAX_AREAS = 3
export function edit3SplitsAreas(kind: Edit3Kind, engine: Edit3Engine): boolean {
  return kind === 'movel' && engine === 'flash'
}

/** Com várias áreas: 1 opção (cada área editada uma vez), mesmo preço. */
export function edit3Options(kind: Edit3Kind, areas = 1): number {
  return areas > 1 ? 1 : EDIT3_KINDS[kind].options
}

export function edit3Shares(kind: Edit3Kind, areas = 1): number[] {
  const { nodes } = EDIT3_KINDS[kind]
  const options = edit3Options(kind, areas)
  const base = Math.floor(nodes / options)
  return Array.from({ length: options }, (_, i) => base + (i === 0 ? nodes - base * options : 0))
}

/** Área do bucket onde o print normalizado fica. */
export const EDIT3_SOURCE_AREA = 'edit3-source'
/** Área das máscaras de seleção. */
export const EDIT3_MASK_AREA = 'edit3-mask'
/** Área dos resultados (que podem virar a base da próxima edição). */
export const EDIT3_RESULT_AREA = 'edit3'
/** Abaixo disto a seleção conta como vazia (fração da imagem). */
export const EDIT3_MIN_SELECTION = 0.002
