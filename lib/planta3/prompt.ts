// Planta Humanizada 3.0 — prompt. Client-safe (texto puro).
//
// UM prompt para os três motores: o teste cego compara motor, não prompt
// (mesma resolução, instruções e opções). Por isso esta função não recebe o
// motor — se um dia precisar de perfil por motor, isso vira uma decisão do
// teste, não um detalhe de implementação.
//
// O que mudou em relação ao prompt da Planta 2.x (lib/apresentar/prompts):
//   • A trava geométrica nomeia cada elemento que reprova a saída no teste
//     cego: paredes, portas COM o sentido de abertura, janelas, escadas,
//     elementos fixos, proporção/enquadramento e cômodos.
//   • Circulação virou regra própria: porta, raio de abertura, corredor e
//     patamar de escada ficam livres (o 2.x não falava de circulação, e
//     mobília na frente de porta é o defeito que o portão de tinta não vê —
//     ele mede traço removido/deslocado, não objeto acrescentado).
//   • Opção DESLIGADA vira instrução negativa explícita. No 2.x a opção
//     desligada só sumia do prompt, e os motores mobiliavam/plantavam mesmo
//     assim.
//   • Checagem final no fim, como no Renderizar 3.0.
// Estilo, nível, tipo de projeto, escalada de retry e mapa de bordas vêm do
// 2.x sem mudança.

import {
  LEVEL_DIRECTIVE, PROJECT_TYPE_HINT, STYLE_DIRECTIVE, buildPlanEdgeMapBlock, buildPlanEscalation,
  type HumanizedPlanPromptInput,
} from '@/lib/apresentar/prompts'
import type { HumanizedPlanOptions } from '@/lib/apresentar/config'

export const PLANTA3_GEOMETRY_LOCK = [
  'GEOMETRY LOCK — image 1 is the absolute geometric authority. The output must overlay it line over line; it is the SAME plan with finishes added, never a redesign:',
  '- WALLS: every wall keeps its position, length and thickness. No wall added, removed, moved, shortened or extended.',
  '- DOORS: every door keeps its position, width and swing (hinge side and arc direction). No door closed, removed, moved or added.',
  '- WINDOWS: every window keeps its position and width on the same wall.',
  '- STAIRS AND RAMPS: same footprint, same number of treads, same direction of travel.',
  '- FIXED ELEMENTS: columns, shafts, built-in counters, sanitary and kitchen fixtures already drawn stay where they are.',
  '- ROOMS: same number of rooms with the same shapes. Do not merge, split, add or remove rooms.',
  '- PROPORTIONS: same scale, same aspect ratio and the same framing. No crop, rotation, mirroring, zoom or extra margin.',
  '- VIEW: strict top-down orthographic plan. No perspective, no isometric, no 3D.',
].join('\n')

export const PLANTA3_CIRCULATION = [
  'CIRCULATION — every route through the plan stays usable:',
  '- Door openings, door swing areas, corridors, passages and stair landings stay clear. Furniture, plants and decoration never block a door, its swing, a corridor or a stair.',
  '- Keep realistic clearances (about 80 cm) in front of doors, along corridors and between pieces of furniture.',
].join('\n')

type OptionKey = keyof HumanizedPlanOptions

const OPTION_TEXT: Record<OptionKey, { on: string; off: string }> = {
  applyFloorTextures: {
    on: 'MATERIALS: apply a floor finish per room that fits its use (wood in living rooms and bedrooms, stone or tile in kitchens, bathrooms and service areas, paving outdoors). Each finish fills exactly the room boundary drawn in the original and stops at the walls and door thresholds.',
    off: 'MATERIALS: keep floors as flat, plain tones. No wood, tile or stone textures.',
  },
  addFurniture: {
    on: 'FURNITURE: furnish every room for its use, top-down, at the real scale of the plan, inside the room and clear of the circulation.',
    off: 'FURNITURE: add NO furniture. Rooms stay empty apart from fixtures already drawn in the original.',
  },
  addVegetation: {
    on: 'VEGETATION: add indoor plants and, in outdoor areas that exist in the original (balconies, gardens, yards), planting and trees — only inside existing outlines, never over walls, doors or circulation.',
    off: 'VEGETATION: add NO plants, trees or planting.',
  },
  addSoftShadows: {
    on: 'SHADOWS: soft, consistent shadows under furniture and along walls, all from one direction.',
    off: 'SHADOWS: no cast shadows; flat, even lighting.',
  },
  preserveLines: {
    on: 'LINE WORK: keep the original line work visible on top of the finishes — walls, door swings, windows, stairs and dimension lines stay crisp.',
    off: 'LINE WORK: walls may be rendered as solid fills instead of the original strokes, with exactly the same position and thickness.',
  },
  addRoomLabels: {
    on: 'LABELS: name each room in Brazilian Portuguese (Sala, Cozinha, Suíte, Quarto, Banheiro, Área de serviço, Varanda…) in a small, clean sans-serif inside the room. Reuse names already printed in the original. Text never covers walls, doors or stairs.',
    off: 'LABELS: add NO new text. Keep only text already printed in the original.',
  },
}

/** Ordem fixa: materiais, mobiliário e vegetação primeiro (o pedido do produto). */
const OPTION_ORDER: OptionKey[] = ['applyFloorTextures', 'addFurniture', 'addVegetation', 'addSoftShadows', 'preserveLines', 'addRoomLabels']

export interface Planta3PromptOpts {
  /** Tentativa (1-based). A partir da 2ª entra a escalada do 2.x. */
  attempt?: number
  /** Posição (1-based) do mapa de bordas em image_urls, quando anexado. */
  edgeMapImageIndex?: number | null
}

export function buildPlanta3Prompt(input: HumanizedPlanPromptInput, opts: Planta3PromptOpts = {}): string {
  const attempt = opts.attempt ?? 1
  const escalation = buildPlanEscalation(attempt)
  const edgeBlock = buildPlanEdgeMapBlock(opts.edgeMapImageIndex)
  const options = OPTION_ORDER.map(k => `- ${input.options?.[k] ? OPTION_TEXT[k].on : OPTION_TEXT[k].off}`).join('\n')
  const extra = input.additionalInstructions?.trim()

  return [
    `Humanize this technical ${PROJECT_TYPE_HINT[input.projectType]} (image 1) into a presentation floor plan for the client.`,
    '',
    PLANTA3_GEOMETRY_LOCK,
    '',
    PLANTA3_CIRCULATION,
    ...(escalation ? ['', escalation] : []),
    ...(edgeBlock ? ['', edgeBlock] : []),
    '',
    `STYLE: ${STYLE_DIRECTIVE[input.style]}`,
    '',
    `LEVEL: ${LEVEL_DIRECTIVE[input.level]}`,
    '',
    `WHAT TO ADD (the user's options; anything not listed here is not added):\n${options}`,
    ...(extra
      ? ['', `ADDITIONAL USER INSTRUCTIONS (they complement the options above and never override the geometry lock or the circulation):\n${extra}`]
      : []),
    '',
    'FINAL CHECK before you output: walls, doors and their swings, windows, stairs, fixed elements, rooms, proportions, framing and circulation are identical to image 1. Only finishes, furniture, vegetation, shadows and labels were added, and only as requested above.',
  ].join('\n')
}
