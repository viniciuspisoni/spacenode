// Blocos 3D 3.0 · leitor de GLB, sem dependência.
//
// Lê o que os motores de imagem→3D entregam hoje (medido em 05/12/2026 nas
// saídas de exemplo de Tripo H3.1/H3.5/P1, Rodin 2.5, Hyper3D Low Poly,
// TRELLIS.2, Hunyuan 3.6, Meshy T2.5 e Idol): uma cena com um ou poucos nós,
// triângulos indexados, textura JPEG/PNG/WebP embutida. O leitor achata a
// hierarquia (aplica a matriz de cada nó), junta tudo numa malha só com um
// grupo por material e guarda as texturas em bytes, sem decodificar.
//
// Fora do escopo, com erro claro: Draco e meshopt (nenhum motor manda),
// accessors esparsos, linhas e pontos.
//
// Detalhe que importa: o Hyper3D Low Poly ("Shaded") manda a cor na textura
// EMISSIVA com a cor base preta (luz assada). Sem textura de cor, a emissiva
// vira a cor do bloco; senão o bloco sai preto no SketchUp.

import type { BlockGroup, BlockMaterial, BlockMesh, BlockTexture, TextureMime } from './types'

export class GlbReadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GlbReadError'
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any -- JSON do glTF é dinâmico */
type Json = any

const GLB_MAGIC = 0x46546c67 // 'glTF'
const CHUNK_JSON = 0x4e4f534a
const CHUNK_BIN = 0x004e4942

const UNSUPPORTED_REQUIRED = new Set(['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_texture_basisu'])

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }
const BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }

type Mat4 = Float64Array

function identity(): Mat4 {
  const m = new Float64Array(16)
  m[0] = m[5] = m[10] = m[15] = 1
  return m
}

/** a × b (coluna-maior, como no glTF). */
function mul(a: Mat4, b: Mat4): Mat4 {
  const o = new Float64Array(16)
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]
      o[c * 4 + r] = s
    }
  }
  return o
}

function trs(node: Json): Mat4 {
  if (Array.isArray(node.matrix) && node.matrix.length === 16) return Float64Array.from(node.matrix)
  const [tx, ty, tz] = node.translation ?? [0, 0, 0]
  const [qx, qy, qz, qw] = node.rotation ?? [0, 0, 0, 1]
  const [sx, sy, sz] = node.scale ?? [1, 1, 1]
  const m = new Float64Array(16)
  m[0] = (1 - 2 * (qy * qy + qz * qz)) * sx
  m[1] = 2 * (qx * qy + qz * qw) * sx
  m[2] = 2 * (qx * qz - qy * qw) * sx
  m[4] = 2 * (qx * qy - qz * qw) * sy
  m[5] = (1 - 2 * (qx * qx + qz * qz)) * sy
  m[6] = 2 * (qy * qz + qx * qw) * sy
  m[8] = 2 * (qx * qz + qy * qw) * sz
  m[9] = 2 * (qy * qz - qx * qw) * sz
  m[10] = (1 - 2 * (qx * qx + qy * qy)) * sz
  m[12] = tx; m[13] = ty; m[14] = tz; m[15] = 1
  return m
}

function det3(m: Mat4): number {
  return m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2])
}

/** Inversa-transposta da parte 3×3 (para normais), em linhas. */
function normalMatrix(m: Mat4): number[] {
  const a = m[0], b = m[4], c = m[8]
  const d = m[1], e = m[5], f = m[9]
  const g = m[2], h = m[6], i = m[10]
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g
  const D = -(b * i - c * h), E = a * i - c * g, F = -(a * h - b * g)
  const G = b * f - c * e, H = -(a * f - c * d), I = a * e - b * d
  const det = a * A + b * B + c * C || 1
  // inversa = adj/det; transposta da inversa = cofatores/det.
  return [A / det, B / det, C / det, D / det, E / det, F / det, G / det, H / det, I / det]
}

interface Parsed {
  json: Json
  bin: Uint8Array | null
}

function parseGlb(data: Uint8Array): Parsed {
  if (data.byteLength < 20) throw new GlbReadError('Arquivo GLB vazio ou truncado')
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (dv.getUint32(0, true) !== GLB_MAGIC) throw new GlbReadError('Não é um arquivo GLB')
  if (dv.getUint32(4, true) !== 2) throw new GlbReadError('GLB fora da versão 2')
  let offset = 12
  let json: Json = null
  let bin: Uint8Array | null = null
  while (offset + 8 <= data.byteLength) {
    const len = dv.getUint32(offset, true)
    const type = dv.getUint32(offset + 4, true)
    const start = offset + 8
    if (start + len > data.byteLength) throw new GlbReadError('GLB truncado')
    const chunk = data.subarray(start, start + len)
    if (type === CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(chunk))
    else if (type === CHUNK_BIN && !bin) bin = chunk
    offset = start + len + ((4 - (len % 4)) % 4)
  }
  if (!json) throw new GlbReadError('GLB sem JSON')
  return { json, bin }
}

function decodeDataUri(uri: string): Uint8Array {
  const comma = uri.indexOf(',')
  if (!uri.startsWith('data:') || comma < 0 || !uri.slice(0, comma).includes(';base64')) {
    throw new GlbReadError('Recurso externo no GLB (só embutido é aceito)')
  }
  const raw = atob(uri.slice(comma + 1))
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function bufferBytes(p: Parsed, index: number): Uint8Array {
  const buf = p.json.buffers?.[index]
  if (!buf) throw new GlbReadError('Buffer ausente')
  if (buf.uri == null) {
    if (!p.bin) throw new GlbReadError('GLB sem bloco binário')
    return p.bin
  }
  return decodeDataUri(buf.uri)
}

function viewBytes(p: Parsed, viewIndex: number, cache: Map<number, Uint8Array>): { bytes: Uint8Array; stride: number } {
  const view = p.json.bufferViews?.[viewIndex]
  if (!view) throw new GlbReadError('bufferView ausente')
  let buf = cache.get(view.buffer)
  if (!buf) { buf = bufferBytes(p, view.buffer); cache.set(view.buffer, buf) }
  const start = view.byteOffset ?? 0
  return { bytes: buf.subarray(start, start + view.byteLength), stride: view.byteStride ?? 0 }
}

/** Lê um accessor como Float32 (normaliza inteiros quando `normalized`). */
function readFloat(p: Parsed, accIndex: number, cache: Map<number, Uint8Array>): { data: Float32Array; size: number; count: number } {
  const acc = p.json.accessors?.[accIndex]
  if (!acc) throw new GlbReadError('Accessor ausente')
  if (acc.sparse) throw new GlbReadError('Accessor esparso não suportado')
  const size = COMPONENTS[acc.type]
  const ct = acc.componentType as number
  const cb = BYTES[ct]
  if (!size || !cb) throw new GlbReadError('Accessor com tipo desconhecido')
  const count = acc.count as number
  const out = new Float32Array(count * size)
  if (acc.bufferView == null) return { data: out, size, count }
  const { bytes, stride } = viewBytes(p, acc.bufferView, cache)
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const elemStride = stride || size * cb
  const base = acc.byteOffset ?? 0
  const norm = !!acc.normalized
  for (let i = 0; i < count; i++) {
    const o = base + i * elemStride
    for (let c = 0; c < size; c++) {
      const at = o + c * cb
      let v: number
      switch (ct) {
        case 5126: v = dv.getFloat32(at, true); break
        case 5121: v = dv.getUint8(at); if (norm) v /= 255; break
        case 5120: v = dv.getInt8(at); if (norm) v = Math.max(v / 127, -1); break
        case 5123: v = dv.getUint16(at, true); if (norm) v /= 65535; break
        case 5122: v = dv.getInt16(at, true); if (norm) v = Math.max(v / 32767, -1); break
        default: v = dv.getUint32(at, true)
      }
      out[i * size + c] = v
    }
  }
  return { data: out, size, count }
}

function readIndices(p: Parsed, accIndex: number, cache: Map<number, Uint8Array>): Uint32Array {
  const acc = p.json.accessors?.[accIndex]
  if (!acc || acc.bufferView == null) throw new GlbReadError('Índices ausentes')
  const { bytes, stride } = viewBytes(p, acc.bufferView, cache)
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const ct = acc.componentType as number
  const cb = BYTES[ct]
  const step = stride || cb
  const base = acc.byteOffset ?? 0
  const out = new Uint32Array(acc.count)
  for (let i = 0; i < acc.count; i++) {
    const at = base + i * step
    out[i] = ct === 5125 ? dv.getUint32(at, true) : ct === 5123 ? dv.getUint16(at, true) : dv.getUint8(at)
  }
  return out
}

function sniffMime(bytes: Uint8Array, declared?: string): TextureMime | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg'
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp'
  if (declared === 'image/jpeg' || declared === 'image/png' || declared === 'image/webp') return declared
  return null
}

function readTexture(p: Parsed, ref: Json, cache: Map<number, Uint8Array>): BlockTexture | undefined {
  if (!ref || typeof ref.index !== 'number') return undefined
  const tex = p.json.textures?.[ref.index]
  if (!tex) return undefined
  const source = tex.extensions?.EXT_texture_webp?.source ?? tex.source
  const img = p.json.images?.[source]
  if (!img) return undefined
  let bytes: Uint8Array
  if (img.bufferView != null) bytes = viewBytes(p, img.bufferView, cache).bytes
  else if (typeof img.uri === 'string') bytes = decodeDataUri(img.uri)
  else return undefined
  const mime = sniffMime(bytes, img.mimeType)
  if (!mime) return undefined
  // Cópia: a malha não deve segurar o buffer inteiro do GLB original vivo.
  return { bytes: bytes.slice(), mime }
}

function readMaterial(p: Parsed, index: number | undefined, cache: Map<number, Uint8Array>): BlockMaterial {
  const m: Json = index != null ? p.json.materials?.[index] ?? {} : {}
  const pbr = m.pbrMetallicRoughness ?? {}
  let baseColorTexture = readTexture(p, pbr.baseColorTexture, cache)
  let baseColor = (Array.isArray(pbr.baseColorFactor) ? pbr.baseColorFactor : [1, 1, 1, 1]) as [number, number, number, number]
  if (!baseColorTexture && m.emissiveTexture) {
    // Luz assada na emissiva (Hyper3D "Shaded"): é ela a cor do objeto.
    baseColorTexture = readTexture(p, m.emissiveTexture, cache)
    if (baseColorTexture) baseColor = [1, 1, 1, baseColor[3] ?? 1]
  }
  return {
    name: typeof m.name === 'string' && m.name.trim() ? m.name.trim() : `material-${(index ?? 0) + 1}`,
    baseColor,
    baseColorTexture,
    metallic: typeof pbr.metallicFactor === 'number' ? pbr.metallicFactor : 1,
    roughness: typeof pbr.roughnessFactor === 'number' ? pbr.roughnessFactor : 1,
    metallicRoughnessTexture: readTexture(p, pbr.metallicRoughnessTexture, cache),
    normalTexture: readTexture(p, m.normalTexture, cache),
    doubleSided: !!m.doubleSided,
  }
}

/** Normais suaves por vértice (média ponderada pela área), para malha sem NORMAL. */
export function computeNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  const n = new Float32Array(positions.length)
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    for (const i of [a, b, c]) { n[i] += nx; n[i + 1] += ny; n[i + 2] += nz }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l
  }
  return n
}

interface Piece {
  positions: Float32Array
  normals: Float32Array | null
  uvs: Float32Array | null
  indices: Uint32Array
  material: number
}

/** GLB → malha canônica (ainda no eixo do glTF: Y para cima). */
export function readGlb(data: Uint8Array): BlockMesh {
  const p = parseGlb(data)
  const json = p.json
  const required: string[] = json.extensionsRequired ?? []
  const blocked = required.filter(e => UNSUPPORTED_REQUIRED.has(e))
  if (blocked.length) throw new GlbReadError(`GLB com compressão não suportada: ${blocked.join(', ')}`)

  const cache = new Map<number, Uint8Array>()
  const pieces: Piece[] = []
  const materialSlot = new Map<number, number>()
  const materials: BlockMaterial[] = []
  const slotFor = (matIndex: number | undefined): number => {
    const key = matIndex ?? -1
    let slot = materialSlot.get(key)
    if (slot == null) {
      slot = materials.length
      materials.push(readMaterial(p, matIndex, cache))
      materialSlot.set(key, slot)
    }
    return slot
  }

  const visit = (nodeIndex: number, parent: Mat4, depth: number) => {
    if (depth > 64) throw new GlbReadError('Hierarquia de nós profunda demais')
    const node = json.nodes?.[nodeIndex]
    if (!node) return
    const world = mul(parent, trs(node))
    if (typeof node.mesh === 'number') {
      const mesh = json.meshes?.[node.mesh]
      const nm = normalMatrix(world)
      const flip = det3(world) < 0
      for (const prim of mesh?.primitives ?? []) {
        const mode = prim.mode ?? 4
        if (mode !== 4) continue // só triângulos
        if (typeof prim.attributes?.POSITION !== 'number') continue
        const pos = readFloat(p, prim.attributes.POSITION, cache)
        const count = pos.count
        const positions = new Float32Array(count * 3)
        for (let i = 0; i < count; i++) {
          const x = pos.data[i * 3], y = pos.data[i * 3 + 1], z = pos.data[i * 3 + 2]
          positions[i * 3] = world[0] * x + world[4] * y + world[8] * z + world[12]
          positions[i * 3 + 1] = world[1] * x + world[5] * y + world[9] * z + world[13]
          positions[i * 3 + 2] = world[2] * x + world[6] * y + world[10] * z + world[14]
        }
        let normals: Float32Array | null = null
        if (typeof prim.attributes.NORMAL === 'number') {
          const nr = readFloat(p, prim.attributes.NORMAL, cache).data
          normals = new Float32Array(count * 3)
          for (let i = 0; i < count; i++) {
            const x = nr[i * 3], y = nr[i * 3 + 1], z = nr[i * 3 + 2]
            const nx = nm[0] * x + nm[1] * y + nm[2] * z
            const ny = nm[3] * x + nm[4] * y + nm[5] * z
            const nz = nm[6] * x + nm[7] * y + nm[8] * z
            const l = Math.hypot(nx, ny, nz) || 1
            normals[i * 3] = nx / l; normals[i * 3 + 1] = ny / l; normals[i * 3 + 2] = nz / l
          }
        }
        const uvs = typeof prim.attributes.TEXCOORD_0 === 'number' ? readFloat(p, prim.attributes.TEXCOORD_0, cache).data : null
        let indices = typeof prim.indices === 'number'
          ? readIndices(p, prim.indices, cache)
          : Uint32Array.from({ length: count - (count % 3) }, (_, i) => i)
        if (flip) {
          indices = indices.slice()
          for (let t = 0; t < indices.length; t += 3) { const s = indices[t + 1]; indices[t + 1] = indices[t + 2]; indices[t + 2] = s }
        }
        pieces.push({ positions, normals, uvs, indices, material: slotFor(prim.material) })
      }
    }
    for (const child of node.children ?? []) visit(child, world, depth + 1)
  }

  const sceneIndex = json.scene ?? 0
  const roots: number[] = json.scenes?.[sceneIndex]?.nodes ?? (json.nodes ?? []).map((_: unknown, i: number) => i)
  for (const r of roots) visit(r, identity(), 0)
  if (!pieces.length) throw new GlbReadError('GLB sem malha de triângulos')

  // Junta as peças, agrupadas por material (ordem estável).
  const vTotal = pieces.reduce((s, pc) => s + pc.positions.length / 3, 0)
  const iTotal = pieces.reduce((s, pc) => s + pc.indices.length, 0)
  const anyUv = pieces.some(pc => pc.uvs)
  const positions = new Float32Array(vTotal * 3)
  const normalsOut = new Float32Array(vTotal * 3)
  const uvs = anyUv ? new Float32Array(vTotal * 2) : null
  const indices = new Uint32Array(iTotal)
  const groups: BlockGroup[] = []
  let vOff = 0, iOff = 0
  const ordered = [...pieces].sort((a, b) => a.material - b.material)
  for (const pc of ordered) {
    const vc = pc.positions.length / 3
    positions.set(pc.positions, vOff * 3)
    normalsOut.set(pc.normals ?? computeNormals(pc.positions, pc.indices), vOff * 3)
    if (uvs && pc.uvs) uvs.set(pc.uvs, vOff * 2)
    for (let i = 0; i < pc.indices.length; i++) indices[iOff + i] = pc.indices[i] + vOff
    const last = groups[groups.length - 1]
    if (last && last.material === pc.material && last.start + last.count === iOff) last.count += pc.indices.length
    else groups.push({ start: iOff, count: pc.indices.length, material: pc.material })
    vOff += vc
    iOff += pc.indices.length
  }
  return { positions, normals: normalsOut, uvs, indices, groups, materials }
}
