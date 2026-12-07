// Editar 3.0 — prompts dos motores. Os mesmos do bench (tests/bench3/editar/prompt.ts),
// com as regras que a rodada 2 acrescentou (cor preserva o que está na frente;
// remover continua o padrão da parede por cima da área inteira).

import type { Edit3Kind } from './config'

const KIND_RULE: Partial<Record<Edit3Kind, string>> = {
  movel: 'Change only the colour, finish or material of what is inside the region, as requested. Keep its exact shape, edges, proportions, shadows and reflections. Every object in front of it stays exactly as it is.',
  piso: 'Replace the surface finish inside the region as requested. Keep its exact shape, edges, perspective and the shadows and reflections that fall on it. Objects standing on it stay as they are. Use a realistic scale for the room.',
  amostra: 'Apply the material shown in the LAST image exactly: same colour, pattern and texture, at a scale that fits the room. It is a product sample, not inspiration. Never paste it as a flat picture.',
  remover: 'Remove the requested object completely, including its shadow and reflection, and rebuild what would be behind it so the surface continues naturally. The area is larger than the object on purpose: continue the wall or floor pattern (tile joints, boards, texture) straight across it, with the same light and cast shadows as the surroundings. Leave no ghost, outline, flat panel or shadow of the removed object. Remove ONLY the requested object: every other object, plant, piece of furniture, shelf, handle or decoration, even inside the area, stays exactly as it is. Do not invent niches, panels or openings.',
  inserir: 'The outlined area is empty now. Draw the NEW object that was requested so that it clearly fills most of the outlined area, placed where it belongs (standing on the table or floor at the bottom edge of the area, hung on the wall, or laid on the floor), in the scene perspective, with contact shadow and lighting that match the scene. The object must be clearly visible: never return the image unchanged.',
}

/** Recorte com o contorno magenta desenhado (Flash, FLUX.2, Seedream). */
export function localPrompt(kind: Edit3Kind, instruction: string): string {
  return [
    'Image 1 is a crop of an architectural render. Edit ONLY inside the area outlined in magenta. The magenta line is an annotation: it must not appear in the result.',
    `Request (Portuguese): "${instruction}".`,
    KIND_RULE[kind] ?? KIND_RULE.movel,
    'Everything outside the area stays identical: camera, framing, geometry, materials, light. The result must look like the same photograph, with the same light direction, colour temperature, exposure and grain. Photorealistic, no illustration look, no visible seams.',
  ].join('\n')
}

/** Luz na imagem inteira. */
export function globalPrompt(instruction: string): string {
  return [
    'This is a photorealistic architectural render. Change ONLY the lighting as requested.',
    `Request (Portuguese): "${instruction}".`,
    'Keep the camera, framing, geometry, every object, every material and every colour of the surfaces exactly as they are. Do not add or remove anything. The result must stay photorealistic.',
  ].join('\n')
}
