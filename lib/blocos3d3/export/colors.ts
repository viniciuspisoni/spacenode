// Blocos 3D 3.0 · cores por parte, para o IFC.
//
// Archicad e Revit importam cor de IFC, mas textura de IFC quase nenhum
// programa BIM lê. Então o IFC sai com 1 a 4 partes de cor chapada: cada
// triângulo pega a cor da textura no centro do seu UV e um k-means junta as
// cores parecidas (tecido, madeira, metal…). É o visual de objeto BIM de
// fabricante, que já vem em cor lisa.

import type { BlockMesh } from '../mesh/types'

/** Imagem decodificada (RGBA 8 bits), do canvas no navegador ou do sharp no servidor. */
export interface RgbaImage {
  width: number
  height: number
  data: Uint8Array | Uint8ClampedArray
}

export interface ColorParts {
  /** Cor de cada parte, sRGB 0–1. */
  palette: [number, number, number][]
  /** Parte de cada triângulo. */
  assignment: Uint8Array
}

function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
}

function sample(img: RgbaImage, u: number, v: number): [number, number, number] {
  const x = Math.min(img.width - 1, Math.max(0, Math.floor((u - Math.floor(u)) * img.width)))
  const y = Math.min(img.height - 1, Math.max(0, Math.floor((v - Math.floor(v)) * img.height)))
  const o = (y * img.width + x) * 4
  return [img.data[o] / 255, img.data[o + 1] / 255, img.data[o + 2] / 255]
}

/**
 * `images[i]` é a textura de cor do material i (ou null). Sem textura, a cor do
 * triângulo é o fator de cor do material.
 */
export function colorParts(mesh: BlockMesh, images: (RgbaImage | null)[], maxParts = 4, seed = 7): ColorParts {
  const triCount = mesh.indices.length / 3
  const cols = new Float32Array(triCount * 3)
  const weights = new Float32Array(triCount)
  const triMat = new Uint16Array(triCount)
  for (const g of mesh.groups) for (let t = g.start / 3; t < (g.start + g.count) / 3; t++) triMat[t] = g.material

  for (let t = 0; t < triCount; t++) {
    const a = mesh.indices[t * 3], b = mesh.indices[t * 3 + 1], c = mesh.indices[t * 3 + 2]
    const m = mesh.materials[triMat[t]]
    const img = images[triMat[t]] ?? null
    let rgb: [number, number, number]
    if (img && mesh.uvs) {
      const u = (mesh.uvs[a * 2] + mesh.uvs[b * 2] + mesh.uvs[c * 2]) / 3
      const v = (mesh.uvs[a * 2 + 1] + mesh.uvs[b * 2 + 1] + mesh.uvs[c * 2 + 1]) / 3
      rgb = sample(img, u, v)
      rgb = [rgb[0] * linearToSrgb(m.baseColor[0]), rgb[1] * linearToSrgb(m.baseColor[1]), rgb[2] * linearToSrgb(m.baseColor[2])]
    } else {
      rgb = [linearToSrgb(m.baseColor[0]), linearToSrgb(m.baseColor[1]), linearToSrgb(m.baseColor[2])]
    }
    cols[t * 3] = rgb[0]; cols[t * 3 + 1] = rgb[1]; cols[t * 3 + 2] = rgb[2]
    // Peso = área: triângulo grande manda mais na cor da parte.
    const p = mesh.positions
    const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2]
    const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2]
    weights[t] = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
  }

  // k-means ponderado, k escolhido pelo ganho: só abre parte nova se ela
  // explica a variação (evita 4 tons do mesmo couro).
  let rnd = seed
  const rand = () => ((rnd = (rnd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
  const run = (k: number) => {
    const centers: number[][] = []
    // k-means++ simplificado (determinístico pela semente).
    centers.push([cols[0], cols[1], cols[2]])
    while (centers.length < k) {
      let best = 0, bestD = -1
      for (let s = 0; s < 64; s++) {
        const t = Math.floor(rand() * triCount)
        let d = Infinity
        for (const c of centers) d = Math.min(d, (cols[t * 3] - c[0]) ** 2 + (cols[t * 3 + 1] - c[1]) ** 2 + (cols[t * 3 + 2] - c[2]) ** 2)
        if (d > bestD) { bestD = d; best = t }
      }
      centers.push([cols[best * 3], cols[best * 3 + 1], cols[best * 3 + 2]])
    }
    const assign = new Uint8Array(triCount)
    let cost = 0
    for (let it = 0; it < 12; it++) {
      const sum = centers.map(() => [0, 0, 0, 0])
      cost = 0
      for (let t = 0; t < triCount; t++) {
        let bi = 0, bd = Infinity
        for (let ci = 0; ci < k; ci++) {
          const c = centers[ci]
          const d = (cols[t * 3] - c[0]) ** 2 + (cols[t * 3 + 1] - c[1]) ** 2 + (cols[t * 3 + 2] - c[2]) ** 2
          if (d < bd) { bd = d; bi = ci }
        }
        assign[t] = bi
        cost += bd * weights[t]
        const w = weights[t] || 1e-9
        sum[bi][0] += cols[t * 3] * w; sum[bi][1] += cols[t * 3 + 1] * w; sum[bi][2] += cols[t * 3 + 2] * w; sum[bi][3] += w
      }
      for (let ci = 0; ci < k; ci++) if (sum[ci][3] > 0) centers[ci] = [sum[ci][0] / sum[ci][3], sum[ci][1] / sum[ci][3], sum[ci][2] / sum[ci][3]]
    }
    return { centers, assign, cost }
  }

  let chosen = run(1)
  for (let k = 2; k <= Math.min(maxParts, 4); k++) {
    const next = run(k)
    if (next.cost > chosen.cost * 0.6) break
    chosen = next
  }
  // Parte sem triângulo some; renumera.
  const used = [...new Set(chosen.assign)].sort((a, b) => a - b)
  const remap = new Map(used.map((c, i) => [c, i]))
  const assignment = chosen.assign.map(c => remap.get(c) ?? 0)
  const palette = used.map(c => chosen.centers[c].map(v => Math.min(1, Math.max(0, v))) as [number, number, number])
  return { palette, assignment }
}
