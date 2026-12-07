// Blocos 3D 3.0 · pós-processamento do modelo que o motor entrega. SERVER-ONLY
// (sharp nas texturas).
//
// Do GLB cru do motor sai o bloco de arquitetura:
//   • eixo Z para cima, frente para −Y, planta alinhada aos eixos
//   • medidas reais: as digitadas pelo usuário; sem elas, as do motor quando
//     ele mede em metros (Tripo auto_size); sem nenhuma, a estimativa da
//     leitura (escala uniforme, sem esticar)
//   • origem no chão, no centro da planta
//   • duas versões: "leve" (SketchUp, Archicad, Revit, ~20 mil triângulos,
//     texturas até 2K) e "detalhe" (render, até 300 mil, cor até 4K)
//   • texturas em JPEG (o WebP do TRELLIS não abre em DAE/OBJ nem no SketchUp)
// Os formatos de cada programa (DAE, OBJ, IFC, DXF) saem da versão leve, no
// navegador, na hora do download (lib/blocos3d3/export).

import sharp from 'sharp'
import { readGlb } from './mesh/glb-read'
import { writeGlb } from './mesh/glb-write'
import { simplifyMesh } from './mesh/simplify'
import {
  alignFootprint, bounds, dimsOf, fitDims, gltfToZUp, groundAndCenter, rotateZ, scaleFactors, scaleMesh, type DimsTarget,
} from './mesh/transform'
import type { BlockMaterial, BlockMesh, BlockTexture, Dims } from './mesh/types'
import { BLOCOS3D3_LIMITS } from './shared'

export type DimsSource = 'usuario' | 'motor' | 'estimativa' | 'nenhuma'

export interface ProcessInput {
  glb: Uint8Array
  name: string
  /** Medidas digitadas (metros). Mandam em tudo. */
  userDims?: DimsTarget | null
  /** O motor entrega em metros (Tripo com auto_size). */
  engineMetric: boolean
  /** Estimativa da leitura da foto (metros), para quando nada mais mede. */
  estimatedDims?: DimsTarget | null
  /** Giro que leva a frente do motor para −Y (config: frontYawDeg). */
  frontYawDeg?: number
}

export interface ProcessStats {
  sourceTriangles: number
  liteTriangles: number
  detailTriangles: number
  materials: number
  rotatedDeg: number
  stretch: number
  dimsSource: DimsSource
  liteBytes: number
  detailBytes: number
  ms: number
}

export interface ProcessOutput {
  lite: Uint8Array
  detail: Uint8Array
  dims: Dims
  stats: ProcessStats
}

/** Faixa em que uma medida do motor é crível para objeto de arquitetura (m). */
function plausible(d: Dims): boolean {
  const max = Math.max(d.width, d.depth, d.height)
  return max >= 0.03 && max <= 12
}

/**
 * A medida do motor só vale quando bate com a leitura da foto (maior lado
 * entre 2/3 e 1,5× o estimado). Bench de 06/12/2026: o auto_size do Tripo
 * errou feio em 3 de 6 objetos (pendente de 50 cm saiu com 128, bacia com 40
 * de altura, muda com metade do tamanho), e a leitura acertou os três.
 * Sem estimativa, a do motor segue valendo.
 */
export function agreesWithEstimate(engine: Dims, estimate: DimsTarget | null | undefined): boolean {
  const e = estimate ? Math.max(estimate.width ?? 0, estimate.depth ?? 0, estimate.height ?? 0) : 0
  if (!(e > 0)) return true
  const ratio = Math.max(engine.width, engine.depth, engine.height) / e
  return ratio >= 2 / 3 && ratio <= 1.5
}

async function toJpeg(t: BlockTexture | undefined, maxSide: number, quality: number): Promise<BlockTexture | undefined> {
  if (!t) return undefined
  try {
    const img = sharp(t.bytes, { failOn: 'none' })
    const meta = await img.metadata()
    const big = Math.max(meta.width ?? 0, meta.height ?? 0) > maxSide
    if (t.mime === 'image/jpeg' && !big) return t
    const bytes = await img
      .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality, mozjpeg: true })
      .toBuffer()
    return { bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), mime: 'image/jpeg' }
  } catch {
    return undefined
  }
}

async function materialsFor(mats: BlockMaterial[], color: number, maps: number): Promise<BlockMaterial[]> {
  return Promise.all(mats.map(async m => ({
    ...m,
    baseColorTexture: await toJpeg(m.baseColorTexture, color, 88),
    metallicRoughnessTexture: await toJpeg(m.metallicRoughnessTexture, maps, 90),
    normalTexture: await toJpeg(m.normalTexture, maps, 92),
  })))
}

export async function processBlock(input: ProcessInput): Promise<ProcessOutput> {
  const t0 = Date.now()
  const mesh: BlockMesh = readGlb(input.glb)
  const sourceTriangles = mesh.indices.length / 3

  gltfToZUp(mesh)
  if (input.frontYawDeg) rotateZ(mesh, (input.frontYawDeg * Math.PI) / 180)
  const rotatedDeg = alignFootprint(mesh)

  let dimsSource: DimsSource = 'nenhuma'
  let stretch = 1
  const user = input.userDims
  const hasUser = !!user && [user.width, user.depth, user.height].some(v => typeof v === 'number' && v > 0)
  if (hasUser) {
    stretch = fitDims(mesh, user!).stretch
    dimsSource = 'usuario'
  } else if (input.engineMetric && plausible(dimsOf(bounds(mesh.positions)))
    && agreesWithEstimate(dimsOf(bounds(mesh.positions)), input.estimatedDims)) {
    dimsSource = 'motor'
  } else if (input.estimatedDims) {
    // Estimativa: escala ÚNICA (média dos eixos estimados), nunca estica.
    const cur = dimsOf(bounds(mesh.positions))
    const given = [input.estimatedDims.width, input.estimatedDims.depth, input.estimatedDims.height]
      .some(v => typeof v === 'number' && v > 0)
    const { sx, sy, sz } = scaleFactors(cur, input.estimatedDims)
    const k = Math.cbrt(sx * sy * sz)
    if (given && Number.isFinite(k) && k > 0) {
      if (Math.abs(k - 1) > 1e-6) scaleMesh(mesh, k, k, k)
      dimsSource = 'estimativa'
    }
  }
  groundAndCenter(mesh)
  const dims = dimsOf(bounds(mesh.positions))

  const L = BLOCOS3D3_LIMITS
  const detailRes = await simplifyMesh(mesh, L.detailTriangles)
  const liteRes = await simplifyMesh(detailRes.mesh, L.liteTriangles)

  const extras = {
    spacenode: {
      unidade: 'metro',
      medidas_m: { largura: dims.width, profundidade: dims.depth, altura: dims.height },
      origem: 'chão, centro da planta',
      medidas_fonte: dimsSource,
    },
  }
  const [detailMats, liteMats] = await Promise.all([
    materialsFor(detailRes.mesh.materials, L.detailColorPx, L.detailMapsPx),
    materialsFor(liteRes.mesh.materials, L.liteColorPx, L.liteMapsPx),
  ])
  const detail = writeGlb({ ...detailRes.mesh, materials: detailMats }, { name: input.name, extras })
  const lite = writeGlb({ ...liteRes.mesh, materials: liteMats }, { name: input.name, extras })

  return {
    lite,
    detail,
    dims,
    stats: {
      sourceTriangles,
      liteTriangles: liteRes.after,
      detailTriangles: detailRes.after,
      materials: mesh.materials.length,
      rotatedDeg: Math.round(rotatedDeg * 10) / 10,
      stretch: Math.round(stretch * 1000) / 1000,
      dimsSource,
      liteBytes: lite.byteLength,
      detailBytes: detail.byteLength,
      ms: Date.now() - t0,
    },
  }
}
