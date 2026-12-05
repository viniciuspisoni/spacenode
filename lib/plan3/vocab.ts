// Planta Humanizada 3.0 · vocabulário. CLIENT-SAFE: só tipos e constantes que
// a tela também usa. Motor, endpoint e custo em US$ ficam em ./config (server).

export type Plan3ProjectType = 'apartamento' | 'casa' | 'comercial' | 'corporativo' | 'paisagismo'
export const PLAN3_PROJECT_TYPES: readonly Plan3ProjectType[] = ['apartamento', 'casa', 'comercial', 'corporativo', 'paisagismo']

export type Plan3RoomKind =
  | 'social' | 'cozinha' | 'dormitorio' | 'banho' | 'servico'
  | 'circulacao' | 'externo' | 'trabalho' | 'comercial' | 'outro'
export const PLAN3_ROOM_KINDS: readonly Plan3RoomKind[] = [
  'social', 'cozinha', 'dormitorio', 'banho', 'servico', 'circulacao', 'externo', 'trabalho', 'comercial', 'outro',
]

export interface Plan3Room {
  /** Nome em português, como vai no rótulo ("Suíte", "Área de Serviço"). */
  name: string
  kind: Plan3RoomKind
  /** Centro e tamanho da caixa do ambiente, em fração da imagem (0..1). */
  cx: number
  cy: number
  w: number
  h: number
  /** Área impressa na planta, copiada como está ("12,40 m²"). Nunca calculada. */
  area?: string
}

export interface Plan3Reading {
  projectType: Plan3ProjectType
  rooms: Plan3Room[]
  /** A planta já traz os nomes dos ambientes escritos. */
  hasPrintedLabels: boolean
  /** Varanda, terraço, jardim, quintal. Dirige o repertório de vegetação. */
  hasOutdoor: boolean
}

export const PLAN3_MAX_ROOMS = 24
export const PLAN3_MAX_NAME = 28
export const PLAN3_MAX_AREA = 14

// ── Estilo: o único controle visual ──────────────────────────────────────────

export type Plan3Style = 'realista' | 'clean' | 'aquarela'
export const PLAN3_STYLES: readonly { id: Plan3Style; label: string; hint: string }[] = [
  { id: 'realista', label: 'Realista', hint: 'Pisos, tapetes e mobiliário com textura e sombra suave.' },
  { id: 'clean',    label: 'Clean',    hint: 'Cores claras e chapadas, com o traço técnico em destaque.' },
  { id: 'aquarela', label: 'Aquarela', hint: 'Aguadas de aquarela sobre o traço, com papel ao fundo.' },
]
export const PLAN3_DEFAULT_STYLE: Plan3Style = 'realista'

export function isPlan3Style(v: unknown): v is Plan3Style {
  return v === 'realista' || v === 'clean' || v === 'aquarela'
}

/** Imagem aceita na tela (o upload direto confere de novo no servidor). */
export const PLAN3_IMAGE_MIME = ['image/jpeg', 'image/png', 'image/webp'] as const
export const PLAN3_MAX_SOURCE_BYTES = 15 * 1024 * 1024
