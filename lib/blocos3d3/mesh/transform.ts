// Blocos 3D 3.0 · eixo, alinhamento, medidas e origem. Puro e isomórfico.
//
// Ordem no pipeline (lib/blocos3d3/process.ts):
//   1. gltfToZUp            Y para cima (glTF) → Z para cima (arquitetura)
//   2. alignFootprint       gira em torno de Z o menor ângulo (≤ 45°) que deixa
//                           a projeção em planta alinhada aos eixos: sofá torto
//                           de 3° vira sofá reto, sem trocar qual lado é a frente
//   3. fitDims              aplica as medidas reais (as do catálogo, digitadas)
//   4. groundAndCenter      apoia no chão (z = 0) e centra em planta
// Os exportadores (navegador) só aplicam escala extra quando o usuário ajusta
// as medidas depois de pronto.

import type { BlockMesh, Box3, Dims } from './types'

export function gltfToZUp(mesh: BlockMesh): void {
  const swap = (a: Float32Array) => {
    for (let i = 0; i < a.length; i += 3) {
      const y = a[i + 1], z = a[i + 2]
      a[i + 1] = -z
      a[i + 2] = y
    }
  }
  swap(mesh.positions)
  swap(mesh.normals)
}

export function bounds(positions: Float32Array): Box3 {
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i += 3) {
    for (let c = 0; c < 3; c++) {
      const v = positions[i + c]
      if (v < min[c]) min[c] = v
      if (v > max[c]) max[c] = v
    }
  }
  return { min, max }
}

export function dimsOf(box: Box3): Dims {
  return {
    width: box.max[0] - box.min[0],
    depth: box.max[1] - box.min[1],
    height: box.max[2] - box.min[2],
  }
}

// ── Alinhamento da planta ─────────────────────────────────────────────────────

/** Envoltória convexa 2D (cadeia monótona de Andrew). Pontos [x0,y0,x1,y1…]. */
export function convexHull2D(points: Float64Array): Float64Array {
  const n = points.length / 2
  if (n < 3) return points.slice()
  const order = Array.from({ length: n }, (_, i) => i)
  order.sort((a, b) => points[a * 2] - points[b * 2] || points[a * 2 + 1] - points[b * 2 + 1])
  const cross = (o: number, a: number, b: number) =>
    (points[a * 2] - points[o * 2]) * (points[b * 2 + 1] - points[o * 2 + 1]) -
    (points[a * 2 + 1] - points[o * 2 + 1]) * (points[b * 2] - points[o * 2])
  const lower: number[] = []
  for (const i of order) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], i) <= 0) lower.pop()
    lower.push(i)
  }
  const upper: number[] = []
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], i) <= 0) upper.pop()
    upper.push(i)
  }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1))
  const out = new Float64Array(hull.length * 2)
  hull.forEach((i, k) => { out[k * 2] = points[i * 2]; out[k * 2 + 1] = points[i * 2 + 1] })
  return out
}

/**
 * Ângulo (radianos, em (−π/4, π/4]) do retângulo de menor área que envolve a
 * planta, e o ganho: área do retângulo alinhado aos eixos de hoje ÷ área do
 * menor. Girar a malha por −ângulo deixa o menor retângulo nos eixos.
 */
export function footprintAngle(mesh: BlockMesh, maxSamples = 60_000): { angle: number; gain: number } {
  const vCount = mesh.positions.length / 3
  const step = Math.max(1, Math.floor(vCount / maxSamples))
  const pts = new Float64Array(Math.ceil(vCount / step) * 2)
  let k = 0
  for (let i = 0; i < vCount; i += step) {
    pts[k++] = mesh.positions[i * 3]
    pts[k++] = mesh.positions[i * 3 + 1]
  }
  const hull = convexHull2D(pts.subarray(0, k))
  const h = hull.length / 2
  if (h < 3) return { angle: 0, gain: 1 }
  let bestArea = Infinity
  let bestAngle = 0
  for (let i = 0; i < h; i++) {
    const j = (i + 1) % h
    const ex = hull[j * 2] - hull[i * 2], ey = hull[j * 2 + 1] - hull[i * 2 + 1]
    if (ex === 0 && ey === 0) continue
    const a = Math.atan2(ey, ex)
    const c = Math.cos(a), s = Math.sin(a)
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity
    for (let q = 0; q < h; q++) {
      const x = hull[q * 2], y = hull[q * 2 + 1]
      const u = x * c + y * s, v = -x * s + y * c
      if (u < minU) minU = u; if (u > maxU) maxU = u
      if (v < minV) minV = v; if (v > maxV) maxV = v
    }
    const area = (maxU - minU) * (maxV - minV)
    if (area < bestArea - 1e-12) { bestArea = area; bestAngle = a }
  }
  // Um retângulo vale a cada 90°: traz para o menor giro possível.
  let a = bestAngle % (Math.PI / 2)
  if (a > Math.PI / 4) a -= Math.PI / 2
  if (a <= -Math.PI / 4) a += Math.PI / 2
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (let q = 0; q < h; q++) {
    const x = hull[q * 2], y = hull[q * 2 + 1]
    if (x < minX) minX = x; if (x > maxX) maxX = x
    if (y < minY) minY = y; if (y > maxY) maxY = y
  }
  const axisArea = (maxX - minX) * (maxY - minY)
  return { angle: a, gain: bestArea > 0 ? axisArea / bestArea : 1 }
}

export function rotateZ(mesh: BlockMesh, angle: number): void {
  const c = Math.cos(angle), s = Math.sin(angle)
  const rot = (a: Float32Array) => {
    for (let i = 0; i < a.length; i += 3) {
      const x = a[i], y = a[i + 1]
      a[i] = x * c - y * s
      a[i + 1] = x * s + y * c
    }
  }
  rot(mesh.positions)
  rot(mesh.normals)
}

/**
 * Endireita a planta quando o motor entrega o objeto levemente torto. Os
 * motores já entregam de frente; o menor retângulo só decide quando o giro é
 * pequeno (até `maxDeg`) e o ganho é real (retângulo ≥ 3% menor). Cadeira de
 * pés abertos ou peça redonda dão um "menor retângulo" diagonal que não quer
 * dizer nada: nas saídas de exemplo de 05/12, o P1 pedia 28,6° e o Hunyuan
 * 45° sem estarem tortos. Devolve o giro aplicado, em graus.
 */
export function alignFootprint(mesh: BlockMesh, minDeg = 1, maxDeg = 12, minGain = 1.03): number {
  const { angle, gain } = footprintAngle(mesh)
  const deg = (angle * 180) / Math.PI
  if (Math.abs(deg) < minDeg || Math.abs(deg) > maxDeg || gain < minGain) return 0
  rotateZ(mesh, -angle)
  return -deg
}

// ── Medidas ──────────────────────────────────────────────────────────────────

export function scaleMesh(mesh: BlockMesh, sx: number, sy: number, sz: number): void {
  const p = mesh.positions, n = mesh.normals
  for (let i = 0; i < p.length; i += 3) {
    p[i] *= sx; p[i + 1] *= sy; p[i + 2] *= sz
    // Normal transforma pela inversa-transposta: divide pela escala.
    const nx = n[i] / sx, ny = n[i + 1] / sy, nz = n[i + 2] / sz
    const l = Math.hypot(nx, ny, nz) || 1
    n[i] = nx / l; n[i + 1] = ny / l; n[i + 2] = nz / l
  }
  if (sx * sy * sz < 0) {
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const s = mesh.indices[t + 1]; mesh.indices[t + 1] = mesh.indices[t + 2]; mesh.indices[t + 2] = s
    }
  }
}

export interface DimsTarget {
  width?: number | null
  depth?: number | null
  height?: number | null
}

/**
 * Fatores de escala por eixo para chegar às medidas pedidas. Eixo sem medida
 * acompanha a média geométrica dos que têm (mantém a proporção da foto); sem
 * nenhuma medida, nada muda. `stretch` = maior/menor fator: acima de ~1,25 a
 * foto e as medidas discordam e a tela avisa.
 */
export function scaleFactors(current: Dims, target: DimsTarget): { sx: number; sy: number; sz: number; stretch: number } {
  const f = (want: number | null | undefined, have: number) =>
    typeof want === 'number' && want > 0 && have > 1e-9 ? want / have : null
  const fx = f(target.width, current.width)
  const fy = f(target.depth, current.depth)
  const fz = f(target.height, current.height)
  const given = [fx, fy, fz].filter((v): v is number => v != null)
  if (!given.length) return { sx: 1, sy: 1, sz: 1, stretch: 1 }
  const mean = Math.exp(given.reduce((s, v) => s + Math.log(v), 0) / given.length)
  const sx = fx ?? mean, sy = fy ?? mean, sz = fz ?? mean
  const all = [sx, sy, sz]
  return { sx, sy, sz, stretch: Math.max(...all) / Math.min(...all) }
}

export function fitDims(mesh: BlockMesh, target: DimsTarget): { dims: Dims; stretch: number } {
  const cur = dimsOf(bounds(mesh.positions))
  const { sx, sy, sz, stretch } = scaleFactors(cur, target)
  if (sx !== 1 || sy !== 1 || sz !== 1) scaleMesh(mesh, sx, sy, sz)
  return { dims: dimsOf(bounds(mesh.positions)), stretch }
}

/** Apoia no chão (z mínimo = 0) e centra a planta na origem. */
export function groundAndCenter(mesh: BlockMesh): void {
  const b = bounds(mesh.positions)
  const cx = (b.min[0] + b.max[0]) / 2
  const cy = (b.min[1] + b.max[1]) / 2
  const cz = b.min[2]
  const p = mesh.positions
  for (let i = 0; i < p.length; i += 3) {
    p[i] -= cx; p[i + 1] -= cy; p[i + 2] -= cz
  }
}

/** Cópia profunda (os exportadores reescalam sem mexer na malha da tela). */
export function cloneMesh(mesh: BlockMesh): BlockMesh {
  return {
    positions: mesh.positions.slice(),
    normals: mesh.normals.slice(),
    uvs: mesh.uvs ? mesh.uvs.slice() : null,
    indices: mesh.indices.slice(),
    groups: mesh.groups.map(g => ({ ...g })),
    materials: mesh.materials,
  }
}
