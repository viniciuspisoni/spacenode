// Ampliar 3.0 · motores e preço. SERVER-ONLY (endpoints e custo em US$ não
// vão para o navegador: a página passa só os nodes).
//
// Decisão do dono, 04/12/2026, sobre o bench do Ampliar (tests/bench3/ampliar,
// 12 casos × 9 motores, medidas contra verdade de campo + rótulos cegos do
// Codex). O resumo está em docs/SPACENODE-3.0-AMPLIAR.md:
//
//   • fiel  = Bria Increase Resolution (SwinIR). Melhor motor fiel nas medidas
//             (PSNR 30,6 contra 27,7 do Topaz V2, F1 de bordas 0,78, ΔE 0,60)
//             e nos rótulos (render 3.0: 4/6; o Topaz V2 de produção: 0/15,
//             inventa detalhe). US$ 0,04 fixo, ~10 s. Motor de tudo.
//   • traço = SeedVR2, só para desenho técnico puro (classify-source diz
//             'line-art'): 2/2 nas plantas, onde o Bria deixa degraus nas
//             diagonais. US$ 0,001 por MP de saída. Mesmo preço para o usuário.
//
// Um preço só, 2× ou 4×, render ou planta: 10 nodes. Régua do Renderizar 3.0
// (lib/render3/config): margem bruta acima de 80% no Essence anual, de 5 em 5.

import { nodesForUsd } from '@/lib/render3/config'
import type { SourceKind } from '@/lib/upscale/types'
import { resultDims, type Upscale3Dims, type Upscale3Factor } from './scale'

export type Upscale3EngineId = 'fiel' | 'traco'

export interface Upscale3EngineSpec {
  id: Upscale3EngineId
  endpoint: string
  /** Gravado em renders.style como 'upscale:<styleKey>' (o Histórico traduz). */
  styleKey: 'ampliar3' | 'ampliar3-traco'
  /** Custo estimado em US$ pela regra publicada do endpoint, para a saída dada. */
  estUsd: (output: Upscale3Dims) => number
  params: (factor: Upscale3Factor) => Record<string, unknown>
}

const mp = (d: Upscale3Dims) => (d.width * d.height) / 1e6

export const UPSCALE3_ENGINES: Record<Upscale3EngineId, Upscale3EngineSpec> = {
  fiel: {
    id: 'fiel',
    endpoint: 'bria/increase-resolution',
    styleKey: 'ampliar3',
    estUsd: () => 0.04,
    // desired_increase vai NÚMERO: em string o endpoint devolve 422 (bench).
    params: f => ({ desired_increase: f, preserve_color: true, preserve_alpha: false, output_type: 'png' }),
  },
  traco: {
    id: 'traco',
    endpoint: 'fal-ai/seedvr/upscale/image',
    styleKey: 'ampliar3-traco',
    // US$ 0,001 por megapixel; estimado sobre a SAÍDA, o caso mais caro.
    estUsd: out => 0.001 * mp(out),
    params: f => ({ upscale_mode: 'factor', upscale_factor: f, noise_scale: 0.1, output_format: 'png' }),
  },
}

/** Preço do clique, igual para 2× e 4×: o que o motor principal pede pela régua. */
export const UPSCALE3_NODES = nodesForUsd(UPSCALE3_ENGINES.fiel.estUsd({ width: 0, height: 0 }))

/**
 * Motor do pedido. Planta vai para o SeedVR2 enquanto o custo dele cabe no
 * preço único; saída maior que isso (~51 MP, um 4× de planta quase quadrada
 * de 2K) segue no Bria, que custa fixo. Assim nenhum pedido fura a margem.
 * `input` são as medidas da imagem enviada; a redução antes do 4× (scale.ts)
 * já entra na conta.
 */
export function chooseUpscale3Engine(kind: SourceKind, input: Upscale3Dims, factor: Upscale3Factor): Upscale3EngineId {
  if (kind !== 'line-art') return 'fiel'
  const cost = UPSCALE3_ENGINES.traco.estUsd(resultDims(input, factor))
  return nodesForUsd(cost) <= UPSCALE3_NODES ? 'traco' : 'fiel'
}

export type Upscale3Format = 'png' | 'jpeg'

/**
 * Formato da entrega. Decisão do dono, 04/12/2026, sobre a medição nas saídas
 * do smoke (docs/SPACENODE-3.0-AMPLIAR.md, "Formato da saída"): foto, render e
 * print saem em JPEG q95 com cor cheia (4:4:4), ~14% do PNG (retrato 8K:
 * 57,7 → 8,1 MB), PSNR ~47 dB, ΔE médio abaixo de 1. Desenho técnico segue em
 * PNG: o JPEG borra traço fino. Vale pela classe da origem, não pelo motor:
 * planta que cai no Bria (grande demais ou reserva) continua PNG.
 */
export function upscale3Format(kind: SourceKind): Upscale3Format {
  return kind === 'line-art' ? 'png' : 'jpeg'
}

/**
 * Os motores devolvem PNG e a recompressão é nossa, para a qualidade não
 * depender do encoder do fornecedor (lib/upscale/MEDICOES.md §1: o JPEG padrão
 * do fal perdia cor e nitidez). Mesmos parâmetros da medição.
 */
export const UPSCALE3_JPEG = { quality: 95, chromaSubsampling: '4:4:4', mozjpeg: true } as const

/** Ordem de tentativa: o escolhido e, se ele falhar, o Bria. */
export function upscale3Attempts(engine: Upscale3EngineId): Upscale3EngineId[] {
  return engine === 'fiel' ? ['fiel'] : [engine, 'fiel']
}
