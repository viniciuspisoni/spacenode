// Animar 3.0 · camada de leitura.
//
// Antes de animar, um modelo de visão lê a imagem e responde o que um diretor
// de fotografia perguntaria: é interior ou exterior, qual o assunto, o que na
// cena pode se mexer sem trair o projeto (vegetação, água, céu, cortina, fogo)
// e quais elementos são âncoras que o vídeo tem de manter idênticos.
//
// A leitura decide os takes oferecidos (só mostra "Revelar" em exterior, só
// mostra "Câmera fixa" quando há algo vivo na cena) e entra no brief do motor.
// Nunca bloqueia: se a visão falhar, o Animar segue com a leitura neutra.

import { geminiVisionJson } from '@/lib/gemini'
import { isTakeId, type TakeId } from './takes'

export type Space = 'interior' | 'exterior' | 'aerial' | 'detail'
export type Ambient = 'vegetation' | 'water' | 'sky' | 'curtains' | 'fire'

export interface ImageReading {
  space: Space
  /** Assunto em inglês curto, vai pro brief. Ex.: "a living room with a sofa facing a glass wall". */
  subject: string
  /** Frase curta em português para o usuário. */
  summary: string
  /** Rótulo curto em português. Ex.: "Sala de estar", "Fachada", "Banheiro". */
  label: string
  ambient: Ambient[]
  /** Até 5 elementos a preservar, em inglês, para o brief. */
  anchors: string[]
  /** Até 3 takes em ordem de preferência. */
  recommended: TakeId[]
  /** Por que o primeiro take foi sugerido, em português. */
  reason: string
  /** Imagem parece desenho técnico / print sem textura? Avisa o usuário. */
  isTechnical: boolean
  source: 'ai' | 'fallback'
}

const SPACES: Space[] = ['interior', 'exterior', 'aerial', 'detail']
const AMBIENTS: Ambient[] = ['vegetation', 'water', 'sky', 'curtains', 'fire']

export const NEUTRAL_READING: ImageReading = {
  space: 'interior',
  subject: '',
  summary: '',
  label: 'Projeto',
  ambient: [],
  anchors: [],
  recommended: ['aproximar', 'deslizar', 'afastar'],
  reason: '',
  isTechnical: false,
  source: 'fallback',
}

const SYSTEM = `You are a director of photography specialized in architectural visualization films.
You read ONE still image (a render, photo or 3D model screenshot) and plan a short silent camera take that animates it without changing the design.
Answer ONLY with JSON, no markdown.`

const USER = `Read the image and return this JSON:
{
  "space": "interior" | "exterior" | "aerial" | "detail",
  "label_pt": short Brazilian Portuguese label of the space, 1-3 words (e.g. "Sala de estar", "Fachada", "Cozinha", "Área da piscina"),
  "summary_pt": one sentence in Brazilian Portuguese, max 110 chars, describing what is seen (style, main materials, light),
  "subject_en": short English noun phrase for the shot subject, max 100 chars,
  "ambient": list from ["vegetation","water","sky","curtains","fire"] — ONLY elements clearly visible that could move naturally (plants/trees, pool/lake/fountain, sky with clouds, fabric curtains, fireplace flame). Empty list if none,
  "anchors_en": up to 5 short English phrases (max 80 chars each) naming the architectural elements the video must keep identical (e.g. "slatted wood ceiling", "black window frames", "marble island"),
  "takes": up to 3 ids in order of preference from ["aproximar","afastar","deslizar","revelar","detalhe","fixa"],
  "reason_pt": one short sentence in Brazilian Portuguese (max 90 chars) saying what the first take will reveal in this image. Never quote take ids or the word "take"; talk about the space (e.g. "Revela a profundidade da sala até a mesa de jantar."),
  "is_technical": true if the image is a flat technical drawing, untextured model screenshot or diagram rather than a realistic render/photo
}
Take guidance:
- aproximar: gentle push-in. Default for rooms, halls and most renders with depth.
- afastar: slow pull-back. Good when the subject fills the frame and there is room around it.
- deslizar: short lateral slide with parallax. Good for kitchens, joinery, layered spaces, long facades.
- revelar: shallow arc around a building. ONLY for exterior or aerial views of a volume.
- detalhe: slow push toward a finish or object. For close-ups, materials, furniture pieces.
- fixa: locked camera, only nature moves. ONLY if ambient is not empty; best for calm views with water, trees or sky.`

function clampText(v: unknown, max: number): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

/** Sanitiza uma leitura vinda do modelo OU do cliente (a rota de geração recebe do browser). */
export function sanitizeReading(raw: unknown, source: ImageReading['source']): ImageReading {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const space = SPACES.includes(r.space as Space) ? (r.space as Space) : 'interior'
  const ambient = Array.isArray(r.ambient)
    ? [...new Set(r.ambient.filter((a): a is Ambient => AMBIENTS.includes(a as Ambient)))]
    : []
  const anchors = Array.isArray(r.anchors ?? r.anchors_en)
    ? ((r.anchors ?? r.anchors_en) as unknown[])
        .map(a => clampText(a, 80))
        .filter(a => a && /^[\p{L}\p{N}\s,.'’()\-/&]+$/u.test(a))
        .slice(0, 5)
    : []
  const takesRaw = (r.recommended ?? r.takes) as unknown
  let recommended = Array.isArray(takesRaw) ? [...new Set(takesRaw.filter(isTakeId))].slice(0, 3) : []
  if (space !== 'exterior' && space !== 'aerial') recommended = recommended.filter(t => t !== 'revelar')
  if (!ambient.length) recommended = recommended.filter(t => t !== 'fixa')
  if (!recommended.length) recommended = NEUTRAL_READING.recommended

  return {
    space,
    subject: clampText(r.subject ?? r.subject_en, 100),
    summary: clampText(r.summary ?? r.summary_pt, 140),
    label: clampText(r.label ?? r.label_pt, 32) || 'Projeto',
    ambient,
    anchors,
    recommended,
    reason: clampText(r.reason ?? r.reason_pt, 120),
    isTechnical: (r.isTechnical ?? r.is_technical) === true,
    source,
  }
}

function parseJson(text: string): unknown {
  const cleaned = text.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  return JSON.parse(start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned)
}

export async function readArchitecturalImage(imageUrl: string): Promise<ImageReading> {
  try {
    const text = await geminiVisionJson({
      system: SYSTEM,
      user: USER,
      imageUrl,
      temperature: 0.2,
      maxTokens: 900,
      timeoutMs: 25_000,
    })
    return sanitizeReading(parseJson(text), 'ai')
  } catch (error) {
    console.error('[animar/reading] leitura falhou:', (error as Error).message)
    return NEUTRAL_READING
  }
}
