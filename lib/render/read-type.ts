// Renderizar clássico — leitura de interior/exterior do print. SERVER-ONLY.
//
// O 3.0 já lê o tipo de projeto da imagem (lib/render3/read). No clássico o
// usuário escolhia Interior/Exterior à mão e, se esquecesse, o render saía com
// segmento, luz e entorno do tipo errado. Esta leitura roda quando o print
// entra (cópia pequena, ~768 px) e só sugere: a tela troca o tipo e avisa,
// e o usuário pode voltar. Gemini Flash, ~US$ 0,0003 por leitura.

import { geminiVisionJsonInline } from '@/lib/gemini'

export type ReadProjectType = 'interior' | 'exterior' | 'unknown'

const SYSTEM = `You classify architectural visualisation screenshots (SketchUp, Revit, Lumion or similar) for a rendering tool.
Return JSON only: {"projectType":"interior"|"exterior"|"unknown"}
- "interior": the camera is inside a room (living room, kitchen, bathroom, office, shop interior, covered balcony seen from inside).
- "exterior": facades, houses, buildings, gardens, pools, landscaping, aerial or street views, courtyards.
- "unknown": ONLY for floor plans, sections, flat elevations or diagrams. Any perspective view of a space is "interior" or "exterior": pick the closer one, never "unknown". Rendered, photographic or untextured screenshots are all fine.`

/** Acha o campo mesmo quando o Flash cerca o JSON com ```json (acontece). */
export function parseReadProjectType(raw: string): ReadProjectType {
  const v = /"projectType"\s*:\s*"([^"]*)"/.exec(raw)?.[1]
  return v === 'interior' || v === 'exterior' ? v : 'unknown'
}

export async function readProjectType(imageBase64: string, mimeType: string): Promise<ReadProjectType> {
  const raw = await geminiVisionJsonInline({
    system: SYSTEM,
    user: 'Image 1 is the screenshot. Classify it.',
    imageBase64,
    mimeType,
    temperature: 0,
    maxTokens: 200,
    timeoutMs: 10_000,
  })
  return parseReadProjectType(raw)
}
