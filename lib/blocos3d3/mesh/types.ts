// Blocos 3D 3.0 · malha canônica.
//
// Todo motor entrega um GLB diferente (um nó com matriz, textura emissiva no
// lugar da cor, WebP, milhões de faces). O leitor achata tudo nesta forma, e o
// resto do pipeline (eixo, medidas, versão leve, exportadores) só conhece ela.
// Isomórfico: roda no servidor (finalização do job) e no navegador (downloads).
//
// Convenção do bloco pronto, a de quem desenha arquitetura: metros, eixo Z para
// cima, frente olhando para −Y (o que a vista "Frente" do SketchUp mostra),
// origem no chão, no centro da projeção em planta. O GLB volta para Y-up na
// escrita, como manda o glTF.

export type TextureMime = 'image/jpeg' | 'image/png' | 'image/webp'

export interface BlockTexture {
  bytes: Uint8Array
  mime: TextureMime
}

export interface BlockMaterial {
  name: string
  /** Fator de cor base (linear, RGBA). */
  baseColor: [number, number, number, number]
  baseColorTexture?: BlockTexture
  metallic: number
  roughness: number
  metallicRoughnessTexture?: BlockTexture
  normalTexture?: BlockTexture
  doubleSided: boolean
}

export interface BlockGroup {
  /** Primeiro índice (em `indices`) do grupo. */
  start: number
  /** Quantidade de índices (3 por triângulo). */
  count: number
  material: number
}

export interface BlockMesh {
  /** xyz por vértice. */
  positions: Float32Array
  /** xyz por vértice, ou null se o motor não mandou (o leitor calcula). */
  normals: Float32Array
  /** uv por vértice na convenção do glTF (v cresce para baixo), ou null. */
  uvs: Float32Array | null
  indices: Uint32Array
  groups: BlockGroup[]
  materials: BlockMaterial[]
}

export interface Box3 {
  min: [number, number, number]
  max: [number, number, number]
}

export interface Dims {
  /** Largura (X), profundidade (Y) e altura (Z), em metros. */
  width: number
  depth: number
  height: number
}

export function triangleCount(mesh: BlockMesh): number {
  return mesh.indices.length / 3
}

export function vertexCount(mesh: BlockMesh): number {
  return mesh.positions.length / 3
}
