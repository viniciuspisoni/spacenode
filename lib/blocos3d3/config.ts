// Blocos 3D 3.0 · motores e preço. SERVER-ONLY por convenção: a tela recebe
// só os nodes (o usuário não vê motor nem custo). Vistas e limites: shared.ts.
//
// Estudo e números em docs/SPACENODE-3.0-BLOCOS-3D.md (pesquisa de 05/12/2026
// no catálogo do fal: 52 endpoints image→3D, preços lidos nas páginas).
//
// Motor de produção PROVISÓRIO: Tripo H3.5 (lançado no fal em 04/12/2026),
// textura "detailed", PBR, auto_size (mede em metros), face_limit 300 mil.
// US$ 0,50 com uma foto ou com quatro. A troca depende do bench com objetos de
// arquitetura (os outros candidatos já estão descritos abaixo, prontos para a
// bancada); nenhum motor entra sem o dono ver o resultado.
//
// Preço pela régua do 3.0 (lib/render3/config: margem bruta ≥ 80% no Essence
// anual, de 5 em 5 nodes): US$ 0,50 + leitura US$ 0,001 → 100 nodes.

import { nodesForUsd } from '@/lib/render3/config'

export { BLOCOS3D3_LIMITS } from './shared'

export type Blocos3D3EngineId = 'tripo-h35' | 'tripo-p1' | 'rodin-25' | 'hyper3d-lowpoly' | 'meshy-t25' | 'trellis-2'

export interface Blocos3D3EngineSpec {
  id: Blocos3D3EngineId
  /** Nome interno (o usuário não vê motor: decisão do dono no 3.0). */
  label: string
  /** Endpoint com uma foto e, se houver, com várias vistas. */
  single: string
  multi?: string
  maxImages: number
  /** Mede em metros (auto_size). Sem isso a escala vem das medidas/leitura. */
  metric: boolean
  /**
   * Giro em torno do eixo vertical (graus, Z para cima) que leva a frente do
   * motor para −Y. glTF manda a frente para +Z (vira −Y sozinha na leitura);
   * o Tripo H3.5 com orientation 'default' entrega de frente para +X (2 de 2
   * saídas de exemplo, conferidas nas vistas em 05/12/2026): −90°. Hunyuan e
   * Meshy conferidos em +Z (0). Os demais ficam em 0 até o bench conferir.
   */
  frontYawDeg: number
  /** Custo por geração em US$ (página do fal, 05/12/2026), na configuração usada. */
  estUsd: number
  /** Monta o input do fal. `dimsCm` só importa para quem aceita (Rodin). */
  input: (images: string[], dimsCm: { width?: number; depth?: number; height?: number } | null) => Record<string, unknown>
}

/** Ordem das vistas que os motores multiview esperam. */
const TRIPO_COMMON = {
  texture: true,
  pbr: true,
  texture_quality: 'detailed',
  geometry_quality: 'standard',
  texture_alignment: 'original_image',
  orientation: 'default',
  auto_size: true,
  face_limit: 300_000,
} as const

export const BLOCOS3D3_ENGINES: Record<Blocos3D3EngineId, Blocos3D3EngineSpec> = {
  'tripo-h35': {
    id: 'tripo-h35',
    label: 'Tripo H3.5',
    single: 'tripo3d/h3.5/image-to-3d',
    multi: 'tripo3d/h3.5/multiview-to-3d',
    maxImages: 4,
    metric: true,
    frontYawDeg: -90,
    estUsd: 0.5, // textura detailed; standard US$ 0,40; geometria detailed +0,15
    input: images => images.length > 1
      ? { image_urls: images, ...TRIPO_COMMON }
      : { image_url: images[0], ...TRIPO_COMMON },
  },
  'tripo-p1': {
    id: 'tripo-p1',
    label: 'Tripo P1 (low-poly)',
    single: 'tripo3d/p1/image-to-3d',
    maxImages: 1,
    metric: false,
    frontYawDeg: 0,
    estUsd: 0.5,
    input: images => ({ image_url: images[0], texture: true }),
  },
  'rodin-25': {
    id: 'rodin-25',
    label: 'Rodin Gen-2.5',
    single: 'fal-ai/hyper3d/rodin/v2.5',
    maxImages: 5,
    metric: false,
    frontYawDeg: 0,
    estUsd: 0.4,
    // bbox_condition: trava as PROPORÇÕES no tamanho do catálogo já na geração
    // (largura = x, altura = y para cima, comprimento = z no eixo do Rodin).
    input: (images, dims) => ({
      image_urls: images,
      material: 'PBR',
      geometry_file_format: 'glb',
      tier: 'Gen-2.5-High',
      quality_mesh_option: '150K Triangle',
      texture_delight: true,
      ...(dims?.width && dims?.depth && dims?.height
        ? { bbox_condition: { width: Math.round(dims.width), height: Math.round(dims.height), length: Math.round(dims.depth) } }
        : {}),
    }),
  },
  'hyper3d-lowpoly': {
    id: 'hyper3d-lowpoly',
    label: 'Hyper3D Low Poly',
    single: 'hyper3d/lowpoly/image-to-3d',
    maxImages: 4,
    metric: false,
    frontYawDeg: 0,
    estUsd: 0.2,
    input: images => ({
      image_urls: images,
      image_labels: ['F', 'L', 'B', 'R'].slice(0, images.length),
      face_count: 8000,
      mesh_mode: 'Quad',
      material: 'PBR',
      geometry_file_format: 'glb',
    }),
  },
  'meshy-t25': {
    id: 'meshy-t25',
    label: 'Meshy T2.5 (Smart Topology)',
    single: 'meshy/t2.5/image-to-3d',
    maxImages: 1,
    metric: false,
    frontYawDeg: 0,
    estUsd: 0.6,
    input: images => ({ image_url: images[0], should_texture: true, enable_pbr: true, target_polycount: 30_000 }),
  },
  'trellis-2': {
    id: 'trellis-2',
    label: 'TRELLIS.2',
    single: 'fal-ai/trellis-2',
    maxImages: 1,
    metric: false,
    frontYawDeg: 0,
    estUsd: 0.3,
    input: images => ({ image_url: images[0], resolution: 1024, texture_size: 2048, decimation_target: 150_000, remesh: true }),
  },
}

/** Motor de produção (provisório até o bench). */
export const BLOCOS3D3_ENGINE: Blocos3D3EngineId = 'tripo-h35'

/** Leitura da foto (nome, categoria BIM, medidas estimadas) por geração, em US$. */
export const BLOCOS3D3_READ_USD = 0.001

export function blocos3d3NodesFor(engine: Blocos3D3EngineId): number {
  return nodesForUsd(BLOCOS3D3_ENGINES[engine].estUsd + BLOCOS3D3_READ_USD)
}

/** Preço único da tela (uma ou quatro fotos custam o mesmo). */
export const BLOCOS3D3_NODES = blocos3d3NodesFor(BLOCOS3D3_ENGINE)
