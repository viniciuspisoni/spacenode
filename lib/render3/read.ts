// Renderizar 3.0 — leitura rápida do print. SERVER-ONLY.
//
// O painel do 3.0 não pergunta mais Interior/Exterior nem segmento: a imagem
// define. Esta leitura devolve o tipo de projeto e a lista de superfícies
// visíveis que o usuário pode trocar por uma amostra. É só para o PAINEL; a
// geração continua preservando tudo o que não for pedido.
//
// Gemini Flash (lib/gemini, já com retry de 503/429): ~US$ 0,001, poucos
// segundos — a leitura completa do bench levava 24–30 s e não cabe no clique.

import { geminiVisionJson } from '@/lib/gemini'
import type { Render3ProjectType } from './prompt'

export interface Render3Surface {
  /** Nome curto em português para o painel ("Piso", "Parede do fundo"). */
  nome: string
  /** Material que aparece hoje ("cimento queimado cinza"). */
  material: string
  /** Onde fica, em inglês, para o prompt ("the grey floor at the bottom of image 1"). */
  where: string
  /** Nome da superfície em inglês, para o prompt ("the floor"). */
  surface: string
}

export interface Render3Reading {
  projectType: Render3ProjectType
  surfaces: Render3Surface[]
}

const SYSTEM = `You read architectural visualisation screenshots (SketchUp, Revit, Lumion or similar) for a rendering tool.
Return JSON only, with this shape:
{"projectType":"interior"|"exterior","surfaces":[{"nome":string,"material":string,"surface":string,"where":string}]}
Rules:
- projectType: "interior" when the camera is inside a room, "exterior" for facades, gardens, aerial or street views.
- surfaces: the large, clearly visible surfaces whose finish a client could swap for a product sample: floor, walls (one entry per distinctly finished wall), ceiling, countertops, joinery/cabinet fronts, backsplash, facade cladding, roof, decking, paving. 2 to 8 entries, largest first. Never list furniture, objects, plants, people or lights.
- One entry per distinct FINISH, not per object. When one piece of joinery mixes finishes (e.g. wood-grain carcass with plain solid-colour drawer fronts, or a lacquered panel inside a wood frame), list each finish as its own entry. A flat solid colour (lacquer, plain MDF, painted) and a wood grain are always different finishes, even when both are brown.
- "nome": short label in Brazilian Portuguese, capitalised, e.g. "Piso", "Parede do fundo", "Frentes dos armários", "Gavetas do rack".
- "material": the current finish in Brazilian Portuguese, short, saying whether it has grain/texture or is plain, e.g. "cimento queimado cinza", "madeira freijó amadeirada", "MDF liso terracota".
- "surface": the same surface in English with an article, e.g. "the floor", "the back wall".
- "where": a short English location hint referring to image 1, e.g. "the grey cement floor at the bottom of image 1".`

const clean = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''

/** Valida a saída do modelo; nunca confia no formato. */
export function parseRender3Reading(raw: string): Render3Reading {
  // O Flash às vezes cerca o JSON com ```json mesmo pedindo application/json:
  // lê do primeiro { ao último }.
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  let data: unknown
  try { data = JSON.parse(start >= 0 && end > start ? raw.slice(start, end + 1) : raw) } catch { throw new Error('leitura: JSON inválido') }
  const o = (data ?? {}) as { projectType?: unknown; surfaces?: unknown }
  const projectType: Render3ProjectType = o.projectType === 'exterior' ? 'exterior' : 'interior'
  const list = Array.isArray(o.surfaces) ? o.surfaces : []
  const seen = new Set<string>()
  const surfaces: Render3Surface[] = []
  for (const item of list) {
    const s = (item ?? {}) as Record<string, unknown>
    const nome = clean(s.nome, 40)
    const surface = clean(s.surface, 60)
    if (!nome || !surface || seen.has(nome.toLowerCase())) continue
    seen.add(nome.toLowerCase())
    surfaces.push({ nome, surface, material: clean(s.material, 60), where: clean(s.where, 160) })
    if (surfaces.length === 8) break
  }
  return { projectType, surfaces }
}

export async function readRender3(imageUrl: string): Promise<Render3Reading> {
  const raw = await geminiVisionJson({
    system: SYSTEM,
    user: 'Image 1 is the screenshot. Read it.',
    imageUrl,
    temperature: 0.1,
    maxTokens: 1200,
    timeoutMs: 20_000,
  })
  return parseRender3Reading(raw)
}
