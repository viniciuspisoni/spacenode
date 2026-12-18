// Animar 3.0 · motores, preço e o que cada um faz.
//
// Dois motores, à escolha do usuário (decisão do dono, 06/12/2026), com nome
// de estrela + "3.0" como no Renderizar 3.0. Nomes batizados pelo dono em
// 07/12/2026; moram em lib/animar3/names (client-safe). O id interno é o que
// fica gravado.
//
//   • Polaris 3.0 = MiniMax H3 Max com câmera controlada (fal), 768p. A câmera
//     anda um caminho curto passado quadro a quadro (lib/animar3/camera). No
//     bench de 05/12 manteve a cena nos 6 casos, com movimento visível, em
//     ~40 s. Não faz câmera fixa (congela a cena) nem termina em outra imagem.
//   • Capella 3.0 = Kling 4.0 (fal), 1080p. Mexe menos, leva 3–6 min, mas faz
//     câmera fixa (só a natureza se move) e termina em outra imagem: no bench
//     o dia → noite com câmera parada saiu ótimo.
//
// Preço pela régua do 3.0 (01/12): margem bruta acima de 80% no Essence anual
// (custo máximo de US$ 0,005176 por node), com US$ 0,02 de entrega por vídeo,
// arredondado para cima de 5 em 5. Mudar aqui muda tela, rota e cobrança.

import { RENDER3_USD_PER_NODE_CAP } from '@/lib/render3/config'
import type { TakeId } from '@/lib/video/direction/takes'
import type { DurationId } from '@/lib/video/direction/engines'
import { H3_TAKES, h3ShortPoses } from './camera'
import { ANIMAR3_ENGINE_NAMES, type Animar3EngineId } from './names'

export type { Animar3EngineId } from './names'

export interface Animar3EngineInput {
  imageUrl: string
  /** Quadro final (Termina em outra imagem); só no motor com supportsEnd. */
  endImageUrl?: string
  prompt: string
  duration: DurationId
  take: TakeId | 'transicao'
}

export interface Animar3EngineSpec {
  id: Animar3EngineId
  name: string
  endpoint: string
  /** Resolução entregue, como a tela mostra. */
  resolution: '768p' | '1080p'
  /** Preço de lista da fal por segundo, nesta resolução. */
  usdPerSecond: number
  supportsEnd: boolean
  takes: readonly TakeId[]
  /** Espera típica, para a tela avisar antes do clique. */
  wait: Record<DurationId, string>
  /** Segundos esperados, só para a barra de progresso da tela. */
  expectedSeconds: Record<DurationId, number>
  buildInput: (input: Animar3EngineInput) => Record<string, unknown>
}

export const ANIMAR3_DELIVERY_USD = 0.02

export const ANIMAR3_ENGINES: Record<Animar3EngineId, Animar3EngineSpec> = {
  polaris: {
    id: 'polaris',
    name: ANIMAR3_ENGINE_NAMES.polaris,
    endpoint: 'minimax/h3-max/camera-controls',
    resolution: '768p',
    // fal: US$ 0,08/s a 768P (05/12/2026). 1080P é refino do 768P a 0,16/s,
    // ainda não testado no bench.
    usdPerSecond: 0.08,
    supportsEnd: false,
    takes: H3_TAKES,
    // Bench de 05/12: 37–43 s por vídeo de 5 s, 6 em paralelo.
    wait: { '5': '~1 min', '10': '~2 min' },
    expectedSeconds: { '5': 50, '10': 100 },
    buildInput: ({ imageUrl, prompt, duration, take }) => {
      const poses = take === 'transicao' ? null : h3ShortPoses(take)
      if (!poses) throw new Error(`Polaris 3.0 não faz o movimento ${take}`)
      return {
        image_url: imageUrl,
        prompt,
        duration: Number(duration),
        resolution: '768P',
        prompt_expansion_mode: 'disabled',
        ...poses,
      }
    },
  },
  capella: {
    id: 'capella',
    name: ANIMAR3_ENGINE_NAMES.capella,
    endpoint: 'kling/v4/image-to-video',
    resolution: '1080p',
    // fal: 1080p cotado a US$ 1,175 por 5 s (26/11/2026).
    usdPerSecond: 0.235,
    supportsEnd: true,
    takes: ['aproximar', 'afastar', 'deslizar', 'revelar', 'detalhe', 'fixa'],
    // Medido em 30/11 e 05/12: 5 s levou de 3 a 6,5 min.
    wait: { '5': '3–6 min', '10': '5–10 min' },
    expectedSeconds: { '5': 280, '10': 480 },
    buildInput: ({ imageUrl, endImageUrl, prompt, duration }) => ({
      start_image_url: imageUrl,
      prompt,
      duration: Number(duration),
      resolution: '1080p',
      hdr: false,
      ...(endImageUrl ? { end_image_url: endImageUrl } : {}),
    }),
  },
  // ── Animar 3.5 (bench de 17/12/2026, 6 casos + 2 transições, 5 s a 1080p).
  // Só entram na tela e na rota com ANIMAR35_ENABLED=1 (lib/animar3/access).
  deneb35: {
    id: 'deneb35',
    name: ANIMAR3_ENGINE_NAMES.deneb35,
    endpoint: 'pixverse/v7/image-to-video',
    resolution: '1080p',
    // fal: US$ 0,14208/s a 1080p (16/12/2026). O formato segue a imagem.
    usdPerSecond: 0.14208,
    // Sem quadro final. No bench foi o mais fiel (nenhuma invenção nos 6
    // casos), com movimento pequeno. Câmera fixa não foi testada.
    supportsEnd: false,
    takes: H3_TAKES,
    // Bench: 87–119 s por vídeo de 5 s. 10 s é estimativa (não rodado).
    wait: { '5': '~2 min', '10': '~3 min' },
    expectedSeconds: { '5': 105, '10': 180 },
    buildInput: ({ imageUrl, prompt, duration }) => ({
      image_url: imageUrl,
      prompt,
      duration: Number(duration),
      resolution: '1080p',
      generate_audio_switch: false,
    }),
  },
  capella35: {
    id: 'capella35',
    name: ANIMAR3_ENGINE_NAMES.capella35,
    // PREVIEW na fal: o nome do endpoint e os parâmetros ainda podem mudar.
    // Só 480p (rascunho) e 1080p; sem quadros do meio, 4K ou HDR.
    endpoint: 'kling/v4.5-preview/image-to-video',
    resolution: '1080p',
    // fal: US$ 0,197/s a 1080p (16/12/2026).
    usdPerSecond: 0.197,
    supportsEnd: true,
    // No bench mexeu bem mais que o Kling 4.0, com a geometria íntegra, e fez
    // o dia → noite com a câmera parada. Câmera fixa sem quadro final não foi
    // testada.
    takes: ['aproximar', 'afastar', 'deslizar', 'revelar', 'detalhe', 'fixa'],
    // Bench: 230–279 s por vídeo de 5 s. 10 s é estimativa (não rodado).
    wait: { '5': '4–5 min', '10': '6–10 min' },
    expectedSeconds: { '5': 260, '10': 480 },
    // Sempre traz trilha de áudio: a entrega tira (lib/video/delivery).
    buildInput: ({ imageUrl, endImageUrl, prompt, duration }) => ({
      start_image_url: imageUrl,
      prompt,
      duration: Number(duration),
      resolution: '1080p',
      ...(endImageUrl ? { end_image_url: endImageUrl } : {}),
    }),
  },
}

export const ANIMAR3_ENGINE_ORDER: readonly Animar3EngineId[] = ['polaris', 'capella']
/** Motores do 3.5, mostrados depois dos do 3.0 quando a chave está ligada. */
export const ANIMAR35_ENGINE_ORDER: readonly Animar3EngineId[] = ['deneb35', 'capella35']

export function isAnimar35Engine(id: Animar3EngineId): boolean {
  return ANIMAR35_ENGINE_ORDER.includes(id)
}

/** Motores oferecidos: os do 3.0 e, com a chave do 3.5, os dois novos. */
export function animar3EngineOrder(with35: boolean): readonly Animar3EngineId[] {
  return with35 ? [...ANIMAR3_ENGINE_ORDER, ...ANIMAR35_ENGINE_ORDER] : ANIMAR3_ENGINE_ORDER
}
export const ANIMAR3_DEFAULT_ENGINE: Animar3EngineId = 'polaris'

export function isAnimar3EngineId(v: unknown): v is Animar3EngineId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(ANIMAR3_ENGINES, v)
}

export function animar3Usd(engine: Animar3EngineId, duration: DurationId): number {
  return ANIMAR3_ENGINES[engine].usdPerSecond * Number(duration) + ANIMAR3_DELIVERY_USD
}

/** Nodes de um vídeo: o mínimo que fecha a margem de 80%, de 5 em 5. */
export function animar3Nodes(engine: Animar3EngineId, duration: DurationId): number {
  return Math.ceil(animar3Usd(engine, duration) / RENDER3_USD_PER_NODE_CAP / 5) * 5
}

/**
 * O motor faz este pedido? Devolve o motivo quando não faz, no texto que a
 * tela mostra.
 */
export function animar3Unsupported(
  engine: Animar3EngineId,
  opts: { take: TakeId; withEnd: boolean },
): string | null {
  const spec = ANIMAR3_ENGINES[engine]
  if (opts.withEnd && !spec.supportsEnd) return `${spec.name} não termina em outra imagem.`
  if (!opts.withEnd && !spec.takes.includes(opts.take)) {
    return opts.take === 'fixa'
      ? `${spec.name} não faz câmera fixa: ele congela a cena.`
      : `${spec.name} não faz este movimento.`
  }
  return null
}

/** O que a tela recebe: sem endpoint nem custo em US$. */
export interface Animar3EngineView {
  id: Animar3EngineId
  name: string
  resolution: string
  supportsEnd: boolean
  takes: TakeId[]
  wait: Record<DurationId, string>
  expectedSeconds: Record<DurationId, number>
  nodes: Record<DurationId, number>
}

export function animar3EngineViews(with35 = false): Animar3EngineView[] {
  return animar3EngineOrder(with35).map(id => {
    const e = ANIMAR3_ENGINES[id]
    return {
      id, name: e.name, resolution: e.resolution, supportsEnd: e.supportsEnd,
      takes: [...e.takes], wait: { ...e.wait }, expectedSeconds: { ...e.expectedSeconds },
      nodes: { '5': animar3Nodes(id, '5'), '10': animar3Nodes(id, '10') },
    }
  })
}
