// Blocos 3D 3.0 · o que a tela e o servidor dividem: vistas, limites,
// medidas, ficha do bloco e nome de arquivo. Sem motor nem custo (ficam em
// config.ts, só no servidor).

import { isCategory, predefinedFor, type BlockCategory } from './categories'

export type ViewSlot = 'front' | 'left' | 'back' | 'right'

export const VIEW_SLOTS: readonly ViewSlot[] = ['front', 'left', 'back', 'right']

export const VIEW_LABEL: Record<ViewSlot, string> = {
  front: 'Frente',
  left: 'Esquerda',
  back: 'Trás',
  right: 'Direita',
}

export const BLOCOS3D3_LIMITS = {
  /** Versão leve: SketchUp, Archicad (GDL), Revit (família). */
  liteTriangles: 20_000,
  /** Versão de render. */
  detailTriangles: 300_000,
  liteColorPx: 2048,
  liteMapsPx: 1024,
  detailColorPx: 4096,
  detailMapsPx: 2048,
  /** Foto: lado menor mínimo e tamanho máximo. */
  minSourceSide: 512,
  maxSourceBytes: 15 * 1024 * 1024,
  /** Medida digitada: de 1 cm a 12 m. */
  minDimCm: 1,
  maxDimCm: 1200,
} as const

/** Medidas em cm vindas da tela → validadas (null = sem medida). */
export function normalizeDimsCm(raw: unknown): { width?: number; depth?: number; height?: number } | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const out: { width?: number; depth?: number; height?: number } = {}
  for (const k of ['width', 'depth', 'height'] as const) {
    const v = typeof r[k] === 'string' ? Number(String(r[k]).replace(',', '.')) : r[k]
    if (typeof v === 'number' && Number.isFinite(v) && v >= BLOCOS3D3_LIMITS.minDimCm && v <= BLOCOS3D3_LIMITS.maxDimCm) {
      out[k] = Math.round(v * 10) / 10
    }
  }
  return Object.keys(out).length ? out : null
}

export function cmToM(d: { width?: number; depth?: number; height?: number } | null): { width?: number; depth?: number; height?: number } | null {
  if (!d) return null
  return {
    ...(d.width ? { width: d.width / 100 } : {}),
    ...(d.depth ? { depth: d.depth / 100 } : {}),
    ...(d.height ? { height: d.height / 100 } : {}),
  }
}

/** Nome de arquivo seguro a partir do nome do bloco. */
export function slugify(name: string): string {
  const s = name
    .normalize('NFD').replace(/\p{M}/gu, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return s || 'bloco'
}

// ── Ficha do bloco ───────────────────────────────────────────────────────────

export type DimsCm = { width?: number; depth?: number; height?: number }

/** O que a leitura da foto propõe e o usuário confirma antes de gerar. */
export interface BlockInfo {
  /** "Poltrona de couro caramelo". */
  name: string
  category: BlockCategory
  /** Tipo pré-definido IFC já validado para a classe da categoria. */
  predefined: string
  /** Acabamentos visíveis ("couro caramelo"), para o IFC e o LEIA-ME. */
  materials: string[]
  /** Medidas que a leitura estima (cm). Só valem quando nada mais mede. */
  estimateCm: DimsCm | null
}

export const DEFAULT_BLOCK_NAME = 'Bloco'

const cleanText = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/\p{Cc}+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : ''

/** Ficha vinda da tela (ou da leitura) → validada. Nunca confia no formato. */
export function normalizeBlockInfo(raw: unknown): BlockInfo {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const category: BlockCategory = isCategory(r.category) ? r.category : 'outro'
  const materials = (Array.isArray(r.materials) ? r.materials : [])
    .map(m => cleanText(m, 40))
    .filter(Boolean)
    .slice(0, 4)
  return {
    name: cleanText(r.name, 80) || DEFAULT_BLOCK_NAME,
    category,
    predefined: predefinedFor(category, typeof r.predefined === 'string' ? r.predefined : null),
    materials,
    estimateCm: normalizeDimsCm(r.estimateCm),
  }
}

/** Resposta da leitura (/api/blocos3d3/read). */
export interface BlockReading {
  info: BlockInfo
  /** A foto mostra um objeto só (falso: ambiente, grupo, nada). */
  singleObject: boolean
  /** Frase curta quando a foto vai dar um bloco ruim; null quando está boa. */
  warning: string | null
}

/** Vistas preenchidas na ordem que o motor espera; null se houver buraco. */
export function orderedViews<T>(views: Partial<Record<ViewSlot, T>>): T[] | null {
  const out: T[] = []
  let gap = false
  for (const slot of VIEW_SLOTS) {
    const v = views[slot]
    if (v == null) { gap = true; continue }
    if (gap) return null
    out.push(v)
  }
  return out.length ? out : null
}

// ── Job como a tela recebe ───────────────────────────────────────────────────

export type Blocos3D3Phase = 'fila' | 'gerando' | 'finalizando'

export interface Blocos3D3Result {
  /** GLB leve (SketchUp, Archicad, Revit): base de todos os pacotes. */
  liteUrl: string
  /** GLB de render (mais detalhe e texturas maiores). */
  detailUrl: string | null
  /** Medidas finais em metros (largura × profundidade × altura). */
  dims: { width: number; depth: number; height: number }
  /** De onde vieram as medidas. */
  dimsSource: 'usuario' | 'motor' | 'estimativa' | 'nenhuma'
  /** Foto e medidas discordam (maior/menor fator de escala > 1,25). */
  stretched: boolean
  liteTriangles: number
  detailTriangles: number
}

export interface Blocos3D3JobView {
  id: string
  status: 'processing' | 'completed' | 'failed'
  phase: Blocos3D3Phase | null
  createdAt: string
  completedAt: string | null
  errorMessage: string | null
  nodesCost: number
  /** Foto da frente (assinada). */
  sourceUrl: string | null
  /** Prévia do motor (assinada), quando houver. */
  previewUrl: string | null
  imageCount: number
  info: BlockInfo
  /** Medidas digitadas antes de gerar (cm). */
  dimsCm: DimsCm | null
  result: Blocos3D3Result | null
}
