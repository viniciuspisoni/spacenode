// Planta Humanizada 3.0 · prompt. CLIENT-SAFE (só strings e tipos).
//
// Derivado do harness da PR #242 (lib/apresentar/humanized-plan-prompt), com
// o painel do 3.0: um estilo, a leitura da planta e a escolha de quem escreve
// os nomes. Três regras mandam no texto:
//
// 1. FIDELIDADE: paredes, portas, janelas, ambientes e proporções da planta
//    são a autoridade. O enquadramento também: os nomes são desenhados nas
//    posições lidas no ORIGINAL, então a planta não pode andar no quadro.
// 2. MOBILIÁRIO POR AMBIENTE, a partir da leitura ("Cozinha: bancada em L,
//    cooktop…"), sempre em vista superior. Sem leitura, a instrução genérica.
// 3. O MODELO NÃO ESCREVE: com os nomes nossos ligados, nenhuma letra; e o
//    texto que a planta já tinha sai, senão o nome aparece duas vezes. Com os
//    nomes desligados, o texto da planta fica como está e nada se acrescenta.

import type { Plan3ProjectType, Plan3Reading, Plan3RoomKind, Plan3Style } from './vocab'

const PROJECT_HINT: Record<Plan3ProjectType, string> = {
  apartamento: 'residential apartment floor plan',
  casa:        'single-family house floor plan',
  comercial:   'commercial floor plan',
  corporativo: 'corporate office floor plan',
  paisagismo:  'landscape plan with planting beds, paving and outdoor zones',
}

const STYLE: Record<Plan3Style, string> = {
  realista:
    'REALISTIC PRESENTATION style: top-down photographic materials — wood or porcelain floors laid to the room walls, ' +
    'rugs, upholstered furniture seen from above, potted plants, soft contact shadows all cast from the same light direction. ' +
    'Warm, natural, real-estate quality. Walls stay crisp and solid.',
  clean:
    'CLEAN TECHNICAL style: light, flat colour fills (warm greys, soft beige, pale wood), simple furniture silhouettes with thin outlines, ' +
    'very subtle shadows, generous white. The technical line work stays dominant and sharp.',
  aquarela:
    'WATERCOLOUR style: soft transparent watercolour washes over the line work, gentle organic edges on furniture and planting, ' +
    'light paper texture in the background. The pencil/CAD lines of the plan stay visible and crisp under the washes.',
}

// Repertório por categoria, sempre em VISTA SUPERIOR — o que o modelo erra
// sozinho (tende a desenhar mobiliário em perspectiva).
const KIND_PROGRAM: Record<Plan3RoomKind, string> = {
  social:     'sofa and armchairs around a coffee table on a rug, TV console, side tables; dining table with chairs where the room is long',
  cozinha:    'counters along the walls with cooktop, sink and fridge, upper cabinets; an island only if the room clearly fits one',
  dormitorio: 'bed against the longest solid wall with a nightstand each side, wardrobe on another wall, bedside rug',
  banho:      'toilet, vanity with basin, shower area or bathtub in the wet corner, small-format floor tiles',
  servico:    'washing machine, laundry tub, tall utility cabinet',
  circulacao: 'keep clear: at most a runner rug or a slim console; never block the passage',
  externo:    'decking or paving, planters and shrubs, outdoor seating with a small table',
  trabalho:   'desk with task chair, shelving along a wall, a meeting table where the room is wide',
  comercial:  'display units, service counter, waiting seating, clear customer circulation',
  outro:      'minimal furniture appropriate to the room size',
}

function roomProgram(reading: Plan3Reading | null): string {
  if (!reading || reading.rooms.length === 0) {
    return 'FURNISH: add appropriate top-down furniture to every room, drawn to the plan\'s own scale.'
  }
  // Agrupado por categoria: 24 linhas soltas competem entre si e o modelo
  // passa a ignorar as últimas. Por categoria são no máximo 10.
  const byKind = new Map<Plan3RoomKind, string[]>()
  for (const r of reading.rooms) byKind.set(r.kind, [...(byKind.get(r.kind) ?? []), r.name])
  return [
    `FURNISH BY ROOM (${reading.rooms.length} rooms read from the drawing). All furniture STRICTLY TOP-DOWN, to the plan's own scale, never in perspective:`,
    ...[...byKind.entries()].map(([kind, names]) => `- ${names.join(', ')} → ${KIND_PROGRAM[kind]}.`),
  ].join('\n')
}

const FIDELITY = [
  'STRUCTURAL FIDELITY (non-negotiable):',
  '- The original drawing is the ABSOLUTE GEOMETRIC AUTHORITY: the output is the SAME plan, humanized — never a different layout.',
  '- Keep every wall, door (and its swing), window, stair, column and room boundary exactly where it is, with the same length and thickness. Walls stay solid and clearly readable.',
  '- Do not add, remove, merge or split rooms. Do not move openings.',
  '- Fixed elements already drawn (sanitary fixtures, counters, built-in furniture) stay in place and are rendered in the new style; never duplicate them.',
  '- Strict TOP-DOWN orthographic view. No perspective, no isometric, no tilt.',
  '- SAME FRAMING: the plan keeps the same position and size inside the image, with the same margins and aspect ratio. Do not crop, pad, rotate, zoom or re-centre.',
].join('\n')

const NO_TEXT_REMOVE =
  'NO TEXT: do not write any room names, labels, titles, area figures, dimensions, north arrows, scale bars or any lettering — ' +
  'not a single character. Any text or dimension annotation printed in the source drawing is cleanly removed and replaced by the floor finish ' +
  'underneath, without touching the walls. Room names are added afterwards by the application.'

const NO_TEXT_KEEP =
  'TEXT: do not add any new text, label or lettering. Text already printed in the source drawing (room names, areas, dimensions) ' +
  'stays exactly as it is, in the same place — never redrawn, translated or restyled.'

export interface Plan3PromptInput {
  style: Plan3Style
  /** Leitura da planta, com os nomes como o usuário deixou. null = leitura falhou. */
  reading: Plan3Reading | null
  /** true = os nomes dos ambientes serão desenhados pela aplicação. */
  labels: boolean
}

export function buildPlan3Prompt({ style, reading, labels }: Plan3PromptInput): string {
  const projectType = reading?.projectType ?? 'apartamento'
  return [
    `Transform this technical ${PROJECT_HINT[projectType]} into a HUMANIZED PRESENTATION floor plan for client review.`,
    '',
    FIDELITY,
    '',
    labels ? NO_TEXT_REMOVE : NO_TEXT_KEEP,
    '',
    `STYLE: ${STYLE[style]}`,
    '',
    roomProgram(reading),
    ...(reading?.hasOutdoor
      ? ['', 'The plan includes outdoor area: treat it as landscape (paving, decking, planting beds, garden furniture), never as interior flooring.']
      : []),
    '',
    'Output: a single top-down humanized floor plan of THIS exact layout and framing, ready for a client presentation.',
  ].join('\n')
}
