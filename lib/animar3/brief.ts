// Animar 3.0 · brief de "Termina em outra imagem".
//
// Os movimentos de câmera usam o brief do Animar (buildDirection, em
// lib/video/direction/takes). Aqui fica o da transição: a câmera parada e a
// cena passando de uma imagem à outra (dia → noite, print → render, antes →
// depois da obra). No bench de 05/12 o Kling 4.0 fez o dia → noite com o
// mesmo ponto de vista e a estrutura intacta.

import type { ImageReading } from '@/lib/video/direction/reading'

export const TRANSITION_MOTION_ID = 'transicao'

export function buildTransitionDirection(opts: { reading: ImageReading | null; note?: string }): string {
  const { reading } = opts
  const anchors = reading?.anchors ?? []
  const note = opts.note?.trim()
  return [
    reading?.subject ? `Architectural ${reading.space} shot of ${reading.subject}.` : 'Architectural visualization shot.',
    'A single continuous take that begins exactly on the first supplied image and ends exactly on the last supplied image, with no cuts or dissolves to black.',
    'The camera is locked off: position, framing, orientation and focal length never change.',
    'The scene transforms smoothly and gradually from the first image into the last one, so that every element ends exactly as it appears in the last image.',
    'Everything the two images share stays rigid and in place: straight edges stay straight, no warping, no morphing, no camera shake.',
    anchors.length ? `Preserve in particular: ${anchors.join('; ')}.` : '',
    note ? `Client note: ${note}.` : '',
    'Silent architectural footage.',
  ].filter(Boolean).join('\n')
}
