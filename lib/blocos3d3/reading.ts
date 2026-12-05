// Blocos 3D 3.0 · leitura da foto. SERVER-ONLY.
//
// Roda assim que a foto da frente sobe, antes de cobrar: a tela mostra o que
// foi entendido (nome, categoria, medidas prováveis) e o usuário corrige antes
// de gerar. Daí saem o nome dos arquivos, a classe IFC (IfcFurniture CHAIR,
// IfcSanitaryTerminal WASHHANDBASIN…), a camada e a escala quando o motor não
// mede. Também avisa quando a foto vai dar um bloco ruim (a sala inteira,
// vários objetos, objeto cortado), sem bloquear.
//
// Gemini Flash (lib/gemini, com retry de 503/429): ~US$ 0,001 e poucos
// segundos. Falha da leitura nunca trava a geração: cai na ficha neutra.

import { geminiVisionJson } from '@/lib/gemini'
import { CATEGORIES, type BlockCategory } from './categories'
import { normalizeBlockInfo, type BlockReading } from './shared'

const CATEGORY_HINTS: Record<BlockCategory, string> = {
  cadeira: 'chairs, stools, benches',
  poltrona: 'armchairs, lounge chairs',
  sofa: 'sofas, loveseats, daybeds, chaises',
  mesa: 'dining, coffee and side tables',
  escrivaninha: 'desks, work tables',
  cama: 'beds, cribs, headboards',
  armario: 'cabinets, wardrobes, sideboards, dressers, buffets, nightstands',
  estante: 'shelves, bookcases, open storage',
  luminaria: 'any lamp or light fixture',
  louca: 'basins, sinks, toilets, bathtubs, taps, showers',
  eletro: 'appliances, TVs, electronics',
  vegetacao: 'plants, trees, planters with plants',
  decoracao: 'vases, sculptures, rugs, cushions, frames, small objects',
  outro: 'anything else',
}

const SYSTEM = `You read a photo that a Brazilian architect wants to turn into a 3D block (furniture, fixture, appliance, plant or decor object) for SketchUp, Archicad or Revit.
Return JSON only, with this shape:
{"nome":string,"categoria":string,"tipo_ifc":string,"medidas_cm":{"largura":number,"profundidade":number,"altura":number},"materiais":[string],"objeto_unico":boolean,"aviso":string|null}
Rules:
- nome: short library name in Brazilian Portuguese with the main material or colour, e.g. "Poltrona de couro caramelo", "Mesa lateral redonda de mármore", "Cuba de apoio oval branca". No brand names unless printed in the photo. Up to 60 characters.
- categoria: one of ${Object.entries(CATEGORY_HINTS).map(([k, v]) => `"${k}" (${v})`).join(', ')}.
- tipo_ifc: the IFC4 predefined type that fits, or "". Furniture: CHAIR, SOFA, TABLE, DESK, BED, SHELF, FILECABINET. Sanitary: WASHHANDBASIN, SINK, TOILETPAN, BATH, SHOWER, BIDET, URINAL. Appliances: REFRIGERATOR, FRIDGE_FREEZER, WASHINGMACHINE, DISHWASHER, MICROWAVE, ELECTRICCOOKER, FREESTANDINGFAN. Lights: POINTSOURCE, DIRECTIONSOURCE.
- medidas_cm: best estimate of the real size in centimetres. largura = width seen from the camera (left to right), profundidade = depth (front to back), altura = height from the floor. Use dimensions written in the photo when there are any; otherwise typical market sizes for that object. Plants include the pot.
- materiais: 1 to 4 visible finishes in Brazilian Portuguese, short, e.g. "couro caramelo", "aço preto fosco", "carvalho natural".
- objeto_unico: true when the photo centres on one object (a piece sold as one item counts). false for a whole room, several separate pieces, or no object.
- aviso: null when the photo is good for a 3D block. Otherwise one short practical sentence in Brazilian Portuguese: the whole room is in the photo, several objects, the object is cut off by the frame, very dark or blurred, a drawing instead of a photo. E.g. "A foto mostra a sala inteira: recorte só a poltrona."`

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined
}

/** Valida a saída do modelo; nunca confia no formato. */
export function parseBlockReading(raw: string): BlockReading {
  // O Flash às vezes cerca o JSON com crases mesmo pedindo JSON: lê do
  // primeiro { ao último }.
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  let data: unknown
  try { data = JSON.parse(start >= 0 && end > start ? raw.slice(start, end + 1) : raw) } catch { throw new Error('leitura: JSON inválido') }
  const o = (data ?? {}) as Record<string, unknown>
  const m = (o.medidas_cm ?? {}) as Record<string, unknown>
  const info = normalizeBlockInfo({
    name: o.nome,
    category: o.categoria,
    predefined: o.tipo_ifc,
    materials: o.materiais,
    estimateCm: { width: num(m.largura), depth: num(m.profundidade), height: num(m.altura) },
  })
  const warning = typeof o.aviso === 'string' ? o.aviso.replace(/\s+/g, ' ').trim().slice(0, 160) : ''
  return {
    info,
    singleObject: o.objeto_unico !== false,
    warning: warning || null,
  }
}

/** Ficha neutra quando a leitura falha (a geração segue normalmente). */
export function fallbackReading(): BlockReading {
  return { info: normalizeBlockInfo({}), singleObject: true, warning: null }
}

export async function readBlockPhoto(imageUrl: string): Promise<BlockReading> {
  const raw = await geminiVisionJson({
    system: SYSTEM,
    user: 'Image 1 is the photo. Read it.',
    imageUrl,
    temperature: 0.1,
    maxTokens: 800,
    timeoutMs: 20_000,
  })
  return parseBlockReading(raw)
}

/** Para testes e para a doc: a lista de categorias que o modelo recebe. */
export const READING_CATEGORIES = Object.keys(CATEGORIES) as BlockCategory[]
