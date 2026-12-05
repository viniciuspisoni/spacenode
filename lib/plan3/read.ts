// Planta Humanizada 3.0 · leitura da planta. SERVER-ONLY (lib/gemini).
//
// Antes de cobrar, uma passada de visão barata (Gemini Flash, ~US$ 0,002) lê
// a planta técnica e devolve o que a tela não precisa perguntar:
//   • tipo de projeto (some o seletor de tipo);
//   • ambientes com nome em português e caixa delimitadora: os nomes passam a
//     ser desenhados por nós, em vetor (lib/plan3/labels), e o prompt passa a
//     mobiliar POR AMBIENTE em vez de "add furniture in every room";
//   • se a planta já traz os nomes impressos e se há área externa;
//   • a área impressa de cada ambiente, quando a planta traz ("12,40 m²"),
//     copiada como está. Nunca calculada.
//
// Origem: harness da PR #242 (set/26). Mudou: modelo (Gemini 3.8 Flash, o de
// lib/gemini), área por ambiente, JSON lido do primeiro { ao último } (o Flash
// às vezes cerca com ```json) e a falha LANÇA: quem chama decide seguir sem
// leitura (a rota /api/plan3/read devolve readingOk=false e a tela segue).
//
// box_2d [ymin, xmin, ymax, xmax] em 0–1000 é a convenção NATIVA de detecção
// do Gemini: pedir em fração ou em pixels rende caixa pior. Convertemos para
// centro + tamanho em 0..1.

import { geminiVisionJson } from '@/lib/gemini'
import {
  PLAN3_MAX_AREA, PLAN3_MAX_NAME, PLAN3_MAX_ROOMS, PLAN3_PROJECT_TYPES, PLAN3_ROOM_KINDS,
  type Plan3ProjectType, type Plan3Reading, type Plan3Room, type Plan3RoomKind,
} from './vocab'

const SYSTEM = `You read technical architectural floor plans and return STRICT JSON. No prose, no markdown fences.

You are given ONE orthographic top-down floor plan (CAD linework, possibly with dimensions, hatching and printed text).

Return this exact shape:
{
  "projectType": "apartamento" | "casa" | "comercial" | "corporativo" | "paisagismo",
  "hasPrintedLabels": boolean,
  "hasOutdoor": boolean,
  "rooms": [
    { "name": string, "kind": string, "area": string | null, "box_2d": [ymin, xmin, ymax, xmax] }
  ]
}

Rules:
- "rooms": one entry per enclosed room or clearly delimited zone. Skip wall cavities, shafts, stairs voids and hatched areas. At most 24.
- "name": the room name in BRAZILIAN PORTUGUESE, Title Case, as an architect would label a presentation plan: Sala, Sala de Estar, Sala de Jantar, Estar/Jantar, Cozinha, Quarto, Suíte, Banheiro, Lavabo, Área de Serviço, Varanda, Hall, Circulação, Closet, Escritório, Home Office, Despensa, Garagem, Jardim, Terraço, Recepção, Sala de Reunião, Copa, Depósito, Loja, Vestiário. If the drawing prints a room name, reuse that exact name. If a type repeats, number it (Quarto 01, Quarto 02). Never invent a room the drawing does not show.
- "kind": one of social, cozinha, dormitorio, banho, servico, circulacao, externo, trabalho, comercial, outro.
- "area": the floor area printed inside that room, copied exactly as printed (e.g. "12,40 m²"). null when the drawing prints no area for it. Never compute or estimate an area.
- "box_2d": the room's bounding box as [ymin, xmin, ymax, xmax], integers on a 0-1000 scale of the image. Be precise: a text label is placed at the centre of this box.
- "hasPrintedLabels": true ONLY if room names are already printed as text inside the rooms.
- "hasOutdoor": true if there is a balcony, terrace, garden, yard or any outdoor area.
- "projectType": apartamento for a flat in a building, casa for a house, comercial for shops/restaurants/clinics, corporativo for offices, paisagismo for a landscape/garden plan.
- If the image is not a floor plan, return "rooms": [] and your best guess for projectType.`

const USER = 'Read this floor plan and return the JSON.'

const clean = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''

/** 0–1000 (convenção do Gemini) → 0..1, com clamp. */
function norm(v: unknown): number | null {
  const n = Number(v)
  if (!Number.isFinite(n)) return null
  return Math.max(0, Math.min(1, n / 1000))
}

function parseRoom(raw: unknown): Plan3Room | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>

  const name = clean(r.name, PLAN3_MAX_NAME)
  if (!name) return null

  const box = Array.isArray(r.box_2d) ? r.box_2d : null
  if (!box || box.length !== 4) return null
  const [y0, x0, y1, x1] = box.map(norm)
  if (y0 === null || x0 === null || y1 === null || x1 === null) return null

  // O modelo às vezes troca a ordem dos cantos: normaliza em vez de descartar.
  const top = Math.min(y0, y1), bottom = Math.max(y0, y1)
  const left = Math.min(x0, x1), right = Math.max(x0, x1)
  const w = right - left
  const h = bottom - top
  // Caixa degenerada não posiciona rótulo nenhum.
  if (w < 0.01 || h < 0.01) return null

  const kindRaw = clean(r.kind, 20).toLowerCase()
  const kind = (PLAN3_ROOM_KINDS as readonly string[]).includes(kindRaw) ? kindRaw as Plan3RoomKind : 'outro'
  const area = clean(r.area, PLAN3_MAX_AREA)

  return { name, kind, cx: left + w / 2, cy: top + h / 2, w, h, ...(area ? { area } : {}) }
}

/** Valida a saída do modelo; nunca confia no formato. Lança em JSON inválido. */
export function parsePlan3Reading(raw: string): Plan3Reading {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  let data: unknown
  try { data = JSON.parse(start >= 0 && end > start ? raw.slice(start, end + 1) : raw) } catch {
    throw new Error('leitura da planta: JSON inválido')
  }
  const o = (data ?? {}) as Record<string, unknown>

  const typeRaw = clean(o.projectType, 20).toLowerCase()
  const projectType = (PLAN3_PROJECT_TYPES as readonly string[]).includes(typeRaw)
    ? typeRaw as Plan3ProjectType
    : 'apartamento'

  const seen = new Set<string>()
  const rooms: Plan3Room[] = []
  for (const item of Array.isArray(o.rooms) ? o.rooms : []) {
    const room = parseRoom(item)
    if (!room) continue
    // Nome repetido (o modelo esqueceu de numerar) vira "Quarto 02".
    let name = room.name
    for (let n = 2; seen.has(name.toLowerCase()); n++) name = `${room.name} ${String(n).padStart(2, '0')}`
    seen.add(name.toLowerCase())
    rooms.push({ ...room, name })
    if (rooms.length === PLAN3_MAX_ROOMS) break
  }

  return {
    projectType,
    rooms,
    hasPrintedLabels: o.hasPrintedLabels === true,
    hasOutdoor: o.hasOutdoor === true || rooms.some(r => r.kind === 'externo'),
  }
}

/**
 * A leitura volta do navegador para /api/plan3 com os nomes como o usuário
 * deixou (renomeou, apagou ambiente). Nada dela é confiado: tipos e números
 * são conferidos de novo e o que não passa sai. null = sem leitura.
 */
export function sanitizePlan3Reading(raw: unknown): Plan3Reading | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const typeRaw = clean(o.projectType, 20).toLowerCase()
  const projectType = (PLAN3_PROJECT_TYPES as readonly string[]).includes(typeRaw)
    ? typeRaw as Plan3ProjectType
    : 'apartamento'
  const frac = (v: unknown): number | null => {
    const n = Number(v)
    return Number.isFinite(n) && n >= 0 && n <= 1 ? n : null
  }
  const rooms: Plan3Room[] = []
  for (const item of Array.isArray(o.rooms) ? o.rooms.slice(0, PLAN3_MAX_ROOMS) : []) {
    const r = (item ?? {}) as Record<string, unknown>
    const name = clean(r.name, PLAN3_MAX_NAME)
    const [cx, cy, w, h] = [frac(r.cx), frac(r.cy), frac(r.w), frac(r.h)]
    if (!name || cx === null || cy === null || w === null || h === null || w < 0.01 || h < 0.01) continue
    const kindRaw = clean(r.kind, 20).toLowerCase()
    const kind = (PLAN3_ROOM_KINDS as readonly string[]).includes(kindRaw) ? kindRaw as Plan3RoomKind : 'outro'
    const area = clean(r.area, PLAN3_MAX_AREA)
    rooms.push({ name, kind, cx, cy, w, h, ...(area ? { area } : {}) })
  }
  return {
    projectType,
    rooms,
    hasPrintedLabels: o.hasPrintedLabels === true,
    hasOutdoor: o.hasOutdoor === true || rooms.some(r => r.kind === 'externo'),
  }
}

export async function readPlan3(imageUrl: string): Promise<Plan3Reading> {
  const raw = await geminiVisionJson({
    system: SYSTEM,
    user: USER,
    imageUrl,
    temperature: 0,      // leitura, não criação
    maxTokens: 2600,     // 24 ambientes × ~80 tokens + folga
    timeoutMs: 30_000,
  })
  return parsePlan3Reading(raw)
}
