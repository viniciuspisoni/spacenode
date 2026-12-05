// Blocos 3D 3.0 · versão leve (SketchUp e BIM).
//
// Os motores entregam de 5 mil (Tripo P1, Hyper3D Low Poly) a 5 milhões de
// triângulos (Tripo H3.5 sem face_limit). Bloco de SketchUp, objeto GDL do
// Archicad e família do Revit pedem malha leve: a versão leve mira
// LITE_TARGET_TRIANGLES. meshoptimizer colapsa arestas para vértices que já
// existem (UV e normal seguem válidos), respeita as costuras de UV e não abre
// buraco. Peso do UV no erro: textura não escorrega na costura.

import { MeshoptSimplifier } from 'meshoptimizer'
import type { BlockMesh } from './types'

export interface SimplifyResult {
  mesh: BlockMesh
  /** Erro relativo ao tamanho do objeto que o simplificador aceitou. */
  error: number
  before: number
  after: number
}

/** Remove vértices sem uso e renumera os índices. */
export function compact(mesh: BlockMesh): BlockMesh {
  const vCount = mesh.positions.length / 3
  const remap = new Int32Array(vCount).fill(-1)
  let next = 0
  for (let i = 0; i < mesh.indices.length; i++) {
    const v = mesh.indices[i]
    if (remap[v] < 0) remap[v] = next++
  }
  const positions = new Float32Array(next * 3)
  const normals = new Float32Array(next * 3)
  const uvs = mesh.uvs ? new Float32Array(next * 2) : null
  for (let v = 0; v < vCount; v++) {
    const r = remap[v]
    if (r < 0) continue
    positions[r * 3] = mesh.positions[v * 3]; positions[r * 3 + 1] = mesh.positions[v * 3 + 1]; positions[r * 3 + 2] = mesh.positions[v * 3 + 2]
    normals[r * 3] = mesh.normals[v * 3]; normals[r * 3 + 1] = mesh.normals[v * 3 + 1]; normals[r * 3 + 2] = mesh.normals[v * 3 + 2]
    if (uvs && mesh.uvs) { uvs[r * 2] = mesh.uvs[v * 2]; uvs[r * 2 + 1] = mesh.uvs[v * 2 + 1] }
  }
  const indices = new Uint32Array(mesh.indices.length)
  for (let i = 0; i < indices.length; i++) indices[i] = remap[mesh.indices[i]]
  return { positions, normals, uvs, indices, groups: mesh.groups.map(g => ({ ...g })), materials: mesh.materials }
}

/**
 * Leva a malha a até `targetTriangles`. Malha que já está abaixo volta só
 * compactada. Cada material é simplificado à parte, na proporção dos seus
 * triângulos.
 */
export async function simplifyMesh(mesh: BlockMesh, targetTriangles: number): Promise<SimplifyResult> {
  const before = mesh.indices.length / 3
  if (before <= targetTriangles) return { mesh: compact(mesh), error: 0, before, after: before }
  await MeshoptSimplifier.ready

  const ratio = targetTriangles / before
  const attrs = mesh.uvs
  const parts: Uint32Array[] = []
  let worst = 0
  for (const g of mesh.groups) {
    const src = mesh.indices.slice(g.start, g.start + g.count)
    const target = Math.max(3, Math.floor((g.count / 3) * ratio) * 3)
    // Erro alto de propósito: quem manda é a meta de triângulos.
    const [out, err] = attrs
      ? MeshoptSimplifier.simplifyWithAttributes(src, mesh.positions, 3, attrs, 2, [0.5, 0.5], null, target, 0.08, [])
      : MeshoptSimplifier.simplify(src, mesh.positions, 3, target, 0.08, [])
    let result = out
    // Malha muito fechada em si pode parar antes da meta: o modo "sloppy"
    // termina o serviço (só quando a meta passou do dobro).
    if (result.length > target * 2) {
      const [sloppy] = MeshoptSimplifier.simplifySloppy(src, mesh.positions, 3, null, target, 0.08)
      if (sloppy.length >= 3) result = sloppy
    }
    parts.push(result)
    worst = Math.max(worst, err)
  }

  const total = parts.reduce((s, p) => s + p.length, 0)
  const indices = new Uint32Array(total)
  const groups = []
  let off = 0
  for (let i = 0; i < parts.length; i++) {
    indices.set(parts[i], off)
    groups.push({ start: off, count: parts[i].length, material: mesh.groups[i].material })
    off += parts[i].length
  }
  const simplified = compact({ ...mesh, indices, groups })
  return { mesh: simplified, error: worst, before, after: total / 3 }
}
