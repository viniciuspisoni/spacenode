// Blocos 3D 3.0 · downloads montados no navegador. CLIENT-ONLY (canvas).
//
// O servidor entrega dois GLBs (leve e render) já no eixo, na medida e com a
// origem no chão. Daqui saem os pacotes de cada programa (export/package):
// DAE e OBJ da versão leve, IFC com as partes de cor, DXF da silhueta. Se o
// usuário muda as medidas depois de pronto, a malha é reescalada aqui (eixo a
// eixo) e os GLBs são regravados, sem nova geração nem custo.

import { readGlb } from './mesh/glb-read'
import { writeGlb } from './mesh/glb-write'
import { bounds, cloneMesh, dimsOf, gltfToZUp, rotateZ, scaleFactors, scaleMesh, type DimsTarget } from './mesh/transform'
import type { BlockMesh, Dims } from './mesh/types'
import { colorParts, type RgbaImage } from './export/colors'
import { buildPackage, type PackageKind, type PackageResult } from './export/package'
import { CATEGORIES } from './categories'
import { slugify, type BlockInfo } from './shared'

/** Lê um GLB do servidor para a malha canônica (Z para cima). */
export function loadBlockMesh(glb: Uint8Array): BlockMesh {
  const mesh = readGlb(glb)
  gltfToZUp(mesh)
  return mesh
}

async function decodeTexture(bytes: Uint8Array, mime: string, side = 256): Promise<RgbaImage | null> {
  try {
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }))
    const canvas = document.createElement('canvas')
    canvas.width = side; canvas.height = side
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(bitmap, 0, 0, side, side)
    bitmap.close()
    const { data } = ctx.getImageData(0, 0, side, side)
    return { width: side, height: side, data }
  } catch {
    return null
  }
}

/**
 * Mesma malha girada em quartos de volta (a frente que o usuário escolheu) e
 * com as medidas pedidas (metros, já na orientação final). Devolve a original
 * quando nada muda. O giro é em torno da origem, que já está no centro da
 * planta: o bloco continua centrado e no chão.
 */
export function transformBlock(
  mesh: BlockMesh,
  turns: number,
  target: DimsTarget | null,
): { mesh: BlockMesh; dims: Dims; changed: boolean } {
  const q = ((turns % 4) + 4) % 4
  let out = mesh
  if (q) {
    out = cloneMesh(mesh)
    rotateZ(out, (q * Math.PI) / 2)
  }
  const current = dimsOf(bounds(out.positions))
  if (target) {
    const { sx, sy, sz } = scaleFactors(current, target)
    if (Math.abs(sx - 1) > 1e-4 || Math.abs(sy - 1) > 1e-4 || Math.abs(sz - 1) > 1e-4) {
      if (out === mesh) out = cloneMesh(mesh)
      scaleMesh(out, sx, sy, sz)
    }
  }
  return { mesh: out, dims: out === mesh ? current : dimsOf(bounds(out.positions)), changed: out !== mesh }
}

/** Mesmos metadados que o servidor grava (lib/blocos3d3/process). */
function blockExtras(dims: Dims) {
  return {
    spacenode: {
      unidade: 'metro',
      medidas_m: { largura: dims.width, profundidade: dims.depth, altura: dims.height },
      origem: 'chão, centro da planta',
      medidas_fonte: 'ajustadas',
    },
  }
}

function rewriteGlb(glb: Uint8Array, turns: number, target: DimsTarget | null, name: string): Uint8Array {
  const { mesh, dims, changed } = transformBlock(loadBlockMesh(glb), turns, target)
  return changed ? writeGlb(mesh, { name, extras: blockExtras(dims) }) : glb
}

export interface MakePackageInput {
  kind: PackageKind
  /** Malha leve já lida (loadBlockMesh). */
  liteMesh: BlockMesh
  liteGlb: Uint8Array
  /** Só para "render" e "tudo": baixado sob demanda. */
  detailGlb?: Uint8Array | null
  info: BlockInfo
  /** Quartos de volta na frente (0–3), escolhidos depois de pronto. */
  turns?: number
  /** Medidas finais em metros quando o usuário ajustou depois de pronto. */
  target: DimsTarget | null
}

export async function makePackage(input: MakePackageInput): Promise<PackageResult> {
  const { info } = input
  const turns = input.turns ?? 0
  const { mesh, dims, changed } = transformBlock(input.liteMesh, turns, input.target)
  const slug = slugify(info.name)
  const block = {
    mesh, name: info.name, slug, category: info.category, predefined: info.predefined, dims,
  }
  const liteGlb = changed ? writeGlb(mesh, { name: info.name, extras: blockExtras(dims) }) : input.liteGlb
  const detailGlb = input.detailGlb && changed
    ? rewriteGlb(input.detailGlb, turns, input.target, info.name)
    : input.detailGlb ?? null

  // Partes de cor só para quem leva IFC (decodificar texturas custa um pouco).
  const needsIfc = input.kind === 'bim' || input.kind === 'ifc' || input.kind === 'tudo'
  let ifc = undefined
  if (needsIfc) {
    const images = await Promise.all(mesh.materials.map(m =>
      m.baseColorTexture ? decodeTexture(m.baseColorTexture.bytes, m.baseColorTexture.mime) : Promise.resolve(null),
    ))
    // Sem partNames: a ordem das partes (k-means) não casa com a lista de
    // materiais lida da foto, e nome errado numa tabela BIM é pior que neutro.
    ifc = { parts: colorParts(mesh, images) }
  }
  return buildPackage(input.kind, { block, liteGlb, detailGlb, ifc })
}

export function saveFile(result: PackageResult): void {
  const href = URL.createObjectURL(new Blob([result.data as BlobPart], { type: result.mime }))
  const a = document.createElement('a')
  a.href = href
  a.download = result.filename
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(href), 10_000)
}

/** Rótulo da classe IFC para a tela ("IfcFurniture · CHAIR"). */
export function ifcLabel(info: BlockInfo): string {
  const cls = CATEGORIES[info.category].ifcClass
  return info.predefined && info.predefined !== 'NOTDEFINED' ? `${cls} · ${info.predefined}` : cls
}
