// Blocos 3D 3.0 · base comum dos exportadores (isomórfico).

import type { BlockCategory } from '../categories'
import type { BlockMesh, BlockTexture, Dims } from '../mesh/types'

export interface ExportBlock {
  /** Malha canônica: metros, Z para cima, frente −Y, origem no chão. */
  mesh: BlockMesh
  /** Nome legível ("Poltrona de couro caramelo"). */
  name: string
  /** Base dos nomes de arquivo ("poltrona-de-couro-caramelo"). */
  slug: string
  category: BlockCategory
  /** Tipo pré-definido IFC já validado (categories.predefinedFor). */
  predefined: string
  dims: Dims
}

export interface ExportFile {
  path: string
  data: Uint8Array
}

export const enc = (s: string) => new TextEncoder().encode(s)

export function texExt(t: BlockTexture): string {
  return t.mime === 'image/png' ? 'png' : t.mime === 'image/webp' ? 'webp' : 'jpg'
}

/** Arquivos de textura (cor) de cada material, nomeados pelo bloco. */
export function colorTextureFiles(b: ExportBlock): { files: ExportFile[]; byMaterial: (string | null)[] } {
  const files: ExportFile[] = []
  const byMaterial = b.mesh.materials.map((m, i) => {
    const t = m.baseColorTexture
    if (!t) return null
    const suffix = b.mesh.materials.length > 1 ? `-${i + 1}` : ''
    const path = `texturas/${b.slug}${suffix}.${texExt(t)}`
    files.push({ path, data: t.bytes })
    return path
  })
  return { files, byMaterial }
}

/** Número curto e estável para texto (sem notação científica). */
export function num(v: number, digits: number): string {
  const s = v.toFixed(digits)
  return s === `-${(0).toFixed(digits)}` ? (0).toFixed(digits) : s
}

/** Nome de material seguro para OBJ/DAE (sem espaço nem acento). */
export function safeId(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'material'
}

export function materialName(b: ExportBlock, i: number): string {
  return safeId(`${b.slug}${b.mesh.materials.length > 1 ? `_${i + 1}` : ''}`)
}

export function fmtCm(m: number): string {
  return `${Math.round(m * 1000) / 10}`.replace('.', ',')
}

export function dimsLabel(d: Dims): string {
  return `${fmtCm(d.width)} × ${fmtCm(d.depth)} × ${fmtCm(d.height)} cm`
}
