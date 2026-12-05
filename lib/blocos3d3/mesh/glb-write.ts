// Blocos 3D 3.0 · escritor de GLB, sem dependência.
//
// Escreve a malha canônica (Z para cima) de volta como glTF 2.0 (Y para cima),
// um nó só com o nome do bloco, um primitivo por material, PBR metálico/
// rugosidade. É o arquivo que o SketchUp 2025+ importa com materiais PBR e que
// o visualizador da página carrega.

import type { BlockMesh, BlockTexture } from './types'

interface WriteOpts {
  /** Nome do nó e da malha (aparece como nome do componente). */
  name: string
  generator?: string
  /** Metadados livres em asset.extras (medidas, origem). */
  extras?: Record<string, unknown>
}

function pad4(n: number): number {
  return (4 - (n % 4)) % 4
}

/** Malha canônica (Z para cima, metros) → GLB (Y para cima). */
export function writeGlb(mesh: BlockMesh, opts: WriteOpts): Uint8Array {
  const vCount = mesh.positions.length / 3
  // Z-up → Y-up: (x, y, z) → (x, z, −y). Frente −Y vira +Z, a do glTF.
  const pos = new Float32Array(mesh.positions.length)
  const nrm = new Float32Array(mesh.normals.length)
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < vCount; i++) {
    const x = mesh.positions[i * 3], y = mesh.positions[i * 3 + 1], z = mesh.positions[i * 3 + 2]
    const X = x, Y = z, Z = -y
    pos[i * 3] = X; pos[i * 3 + 1] = Y; pos[i * 3 + 2] = Z
    if (X < min[0]) min[0] = X; if (X > max[0]) max[0] = X
    if (Y < min[1]) min[1] = Y; if (Y > max[1]) max[1] = Y
    if (Z < min[2]) min[2] = Z; if (Z > max[2]) max[2] = Z
    nrm[i * 3] = mesh.normals[i * 3]
    nrm[i * 3 + 1] = mesh.normals[i * 3 + 2]
    nrm[i * 3 + 2] = -mesh.normals[i * 3 + 1]
  }

  const chunks: Uint8Array[] = []
  let binLength = 0
  const bufferViews: Record<string, unknown>[] = []
  const pushView = (bytes: Uint8Array, target?: number): number => {
    const pad = pad4(binLength)
    if (pad) { chunks.push(new Uint8Array(pad)); binLength += pad }
    bufferViews.push({ buffer: 0, byteOffset: binLength, byteLength: bytes.byteLength, ...(target ? { target } : {}) })
    chunks.push(bytes)
    binLength += bytes.byteLength
    return bufferViews.length - 1
  }
  const asBytes = (a: Float32Array | Uint32Array | Uint16Array) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength)

  const accessors: Record<string, unknown>[] = []
  const posView = pushView(asBytes(pos), 34962)
  accessors.push({ bufferView: posView, componentType: 5126, count: vCount, type: 'VEC3', min, max })
  const POSITION = accessors.length - 1
  const nrmView = pushView(asBytes(nrm), 34962)
  accessors.push({ bufferView: nrmView, componentType: 5126, count: vCount, type: 'VEC3' })
  const NORMAL = accessors.length - 1
  let TEXCOORD_0: number | undefined
  if (mesh.uvs) {
    const uvView = pushView(asBytes(mesh.uvs), 34962)
    accessors.push({ bufferView: uvView, componentType: 5126, count: vCount, type: 'VEC2' })
    TEXCOORD_0 = accessors.length - 1
  }

  const small = vCount < 65536
  const primitives = mesh.groups.map(g => {
    const slice = mesh.indices.subarray(g.start, g.start + g.count)
    const idx = small ? Uint16Array.from(slice) : slice.slice()
    const view = pushView(asBytes(idx), 34963)
    accessors.push({ bufferView: view, componentType: small ? 5123 : 5125, count: g.count, type: 'SCALAR' })
    return {
      attributes: { POSITION, NORMAL, ...(TEXCOORD_0 != null ? { TEXCOORD_0 } : {}) },
      indices: accessors.length - 1,
      material: g.material,
      mode: 4,
    }
  })

  const images: Record<string, unknown>[] = []
  const textures: Record<string, unknown>[] = []
  const imageIndex = new Map<BlockTexture, number>()
  const texRef = (t: BlockTexture | undefined) => {
    if (!t) return undefined
    let ti = imageIndex.get(t)
    if (ti == null) {
      if (t.mime === 'image/webp') return undefined // o pipeline converte antes; WebP exigiria extensão
      const view = pushView(t.bytes)
      images.push({ bufferView: view, mimeType: t.mime })
      textures.push({ sampler: 0, source: images.length - 1 })
      ti = textures.length - 1
      imageIndex.set(t, ti)
    }
    return { index: ti }
  }

  const materials = mesh.materials.map(m => {
    const baseColorTexture = texRef(m.baseColorTexture)
    const metallicRoughnessTexture = texRef(m.metallicRoughnessTexture)
    const normalTexture = texRef(m.normalTexture)
    return {
      name: m.name,
      pbrMetallicRoughness: {
        baseColorFactor: m.baseColor,
        metallicFactor: m.metallic,
        roughnessFactor: m.roughness,
        ...(baseColorTexture ? { baseColorTexture } : {}),
        ...(metallicRoughnessTexture ? { metallicRoughnessTexture } : {}),
      },
      ...(normalTexture ? { normalTexture } : {}),
      ...(m.doubleSided ? { doubleSided: true } : {}),
    }
  })

  const tail = pad4(binLength)
  if (tail) { chunks.push(new Uint8Array(tail)); binLength += tail }

  const json = {
    asset: { version: '2.0', generator: opts.generator ?? 'SpaceNode Blocos 3D 3.0', ...(opts.extras ? { extras: opts.extras } : {}) },
    scene: 0,
    scenes: [{ name: opts.name, nodes: [0] }],
    nodes: [{ name: opts.name, mesh: 0 }],
    meshes: [{ name: opts.name, primitives }],
    materials,
    ...(textures.length ? { textures, images, samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }] } : {}),
    accessors,
    bufferViews,
    buffers: [{ byteLength: binLength }],
  }

  let jsonBytes = new TextEncoder().encode(JSON.stringify(json))
  const jsonPad = pad4(jsonBytes.byteLength)
  if (jsonPad) {
    const padded = new Uint8Array(jsonBytes.byteLength + jsonPad)
    padded.set(jsonBytes)
    padded.fill(0x20, jsonBytes.byteLength)
    jsonBytes = padded
  }

  const total = 12 + 8 + jsonBytes.byteLength + 8 + binLength
  const out = new Uint8Array(total)
  const dv = new DataView(out.buffer)
  dv.setUint32(0, 0x46546c67, true)
  dv.setUint32(4, 2, true)
  dv.setUint32(8, total, true)
  dv.setUint32(12, jsonBytes.byteLength, true)
  dv.setUint32(16, 0x4e4f534a, true)
  out.set(jsonBytes, 20)
  let o = 20 + jsonBytes.byteLength
  dv.setUint32(o, binLength, true)
  dv.setUint32(o + 4, 0x004e4942, true)
  o += 8
  for (const c of chunks) { out.set(c, o); o += c.byteLength }
  return out
}
