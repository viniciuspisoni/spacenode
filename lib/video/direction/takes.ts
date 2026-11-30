// Animar 3.0 · camada de direção.
//
// Um take é um movimento de câmera fechado, escrito para arquitetura: curto,
// estável, verticais retas e sem inventar o que a imagem não mostra. O usuário
// escolhe o take; o texto enviado ao motor sai daqui, montado com a leitura da
// imagem (âncoras a preservar e o que pode se mexer na cena).
//
// Base: docs/ANIMAR-V3.md (piloto de 26/11/2026, direction-v3.mjs).

import type { ImageReading } from './reading'

export const DIRECTION_VERSION = '3.0-1'

export type TakeId =
  | 'aproximar'
  | 'afastar'
  | 'deslizar'
  | 'revelar'
  | 'detalhe'
  | 'fixa'

export interface Take {
  id: TakeId
  label: string
  /** Uma frase do que a câmera faz, mostrada no cartão. */
  note: string
  camera: string
}

export const TAKES: Record<TakeId, Take> = {
  aproximar: {
    id: 'aproximar',
    label: 'Aproximar',
    note: 'Avanço curto para dentro da cena',
    camera:
      'A gentle, continuous forward dolly that keeps moving at a steady pace from the first to the last frame, over a short distance. Keep the original eye level, ' +
      'focal length and vertical lines; the main subject stays centered in its original composition.',
  },
  afastar: {
    id: 'afastar',
    label: 'Afastar',
    note: 'Recuo lento que abre o espaço',
    camera:
      'A slow, continuous backward dolly that keeps moving from the first to the last frame and gently widens the view. Hold eye level and verticals. ' +
      'Do not reveal areas beyond the edges of the original frame beyond a narrow margin.',
  },
  deslizar: {
    id: 'deslizar',
    label: 'Deslizar',
    note: 'Lateral com paralaxe contida',
    camera:
      'A slow, steady left-to-right lateral camera slide that moves continuously from the first to the last frame, ' +
      'over a short distance with subtle parallax. Hold eye level, ' +
      'focal length and orientation. Keep the move within the field supported by the reference.',
  },
  revelar: {
    id: 'revelar',
    label: 'Revelar',
    note: 'Arco curto em torno do volume',
    camera:
      'A shallow lateral arc around the visible building, with verticals upright, no tilt and no ' +
      'excursion behind any edge of the volume. Keep the facade and its full silhouette legible.',
  },
  detalhe: {
    id: 'detalhe',
    label: 'Detalhe',
    note: 'Aproximação lenta de um acabamento',
    camera:
      'A tight, gentle push toward the main focal detail. Keep it sharply legible at the original ' +
      'focal plane. Preserve texture scale, alignment, seams and the existing finish.',
  },
  fixa: {
    id: 'fixa',
    label: 'Câmera fixa',
    note: 'Só a natureza se move',
    camera:
      'A completely locked tripod shot. Hold position, framing, orientation, focal length and ' +
      'focus fixed for the entire take.',
  },
}

export const TAKE_ORDER: TakeId[] = ['aproximar', 'afastar', 'deslizar', 'revelar', 'detalhe', 'fixa']

export function isTakeId(v: unknown): v is TakeId {
  return typeof v === 'string' && Object.hasOwn(TAKES, v)
}

/** Takes que fazem sentido para a imagem lida, na ordem de recomendação. */
export function takesFor(reading: ImageReading | null): TakeId[] {
  if (!reading) return ['aproximar', 'afastar', 'deslizar', 'detalhe']
  const allowed = TAKE_ORDER.filter(id => {
    if (id === 'revelar') return reading.space === 'exterior' || reading.space === 'aerial'
    if (id === 'fixa') return reading.ambient.length > 0
    return true
  })
  const ranked = reading.recommended.filter(id => allowed.includes(id))
  return [...ranked, ...allowed.filter(id => !ranked.includes(id))]
}

const AMBIENT_TEXT: Record<string, string> = {
  vegetation: 'only the leaves of plants already visible sway softly in a light breeze (no new plants appear)',
  water: 'existing water surfaces ripple gently with soft reflections',
  sky: 'clouds already in the sky drift slowly',
  curtains: 'existing curtains move very slightly',
  fire: 'the existing fireplace flame flickers naturally',
}

/**
 * Brief final enviado ao motor. Inglês porque é a língua em que os motores
 * seguem instrução com mais precisão; o usuário nunca vê este texto.
 */
export function buildDirection(opts: {
  take: TakeId
  reading: ImageReading | null
  note?: string
}): string {
  const { take, reading } = opts
  const ambient = reading?.ambient ?? []
  const anchors = reading?.anchors ?? []
  const note = opts.note?.trim()

  const sceneMotion = ambient.length
    ? `Natural motion only where it already exists: ${ambient.map(a => AMBIENT_TEXT[a]).filter(Boolean).join('; ')}. ` +
      'Everything built stays perfectly still.'
    : 'Keep the whole environment still; only the camera moves.'

  return [
    reading?.subject
      ? `Architectural ${reading.space} shot of ${reading.subject}.`
      : 'Architectural visualization shot.',
    'Create a single continuous, stabilized take that begins exactly on the supplied image, ' +
      'in its original visual style, with no cuts or transitions.',
    TAKES[take].camera,
    'Keep building massing, walls, openings, joinery, furniture, materials, lighting and ' +
      'fixtures identical to the reference. Straight edges stay straight, surfaces stay rigid, ' +
      'no warping or morphing. Never add people, vehicles, furniture, plants, leaves, decor or any object ' +
      'that is not in the image, including at the frame edges and through windows; the set of objects stays exactly the same.',
    anchors.length ? `Preserve in particular: ${anchors.join('; ')}.` : '',
    sceneMotion,
    note ? `Client note: ${note}.` : '',
    'Silent architectural footage, realistic camera physics, smooth constant speed.',
  ].filter(Boolean).join('\n')
}
