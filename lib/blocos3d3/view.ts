// Blocos 3D 3.0 · job do banco → o que a tela recebe. SERVER-ONLY.
//
// Reaproveita a tabela blocos3d_jobs (sem migration): o 3.0 se marca com
// options.v = 3 e guarda ali a ficha do bloco, as medidas e o resultado. O
// GLB leve vai em model_glb_key, então o Histórico e o clássico continuam
// abrindo o job como um GLB comum. Bucket `spacenode-media` é privado desde a
// criação: toda key é assinada aqui, a cada emissão.

import type { SupabaseClient } from '@supabase/supabase-js'
import { signStorageKey, signStorageUrl } from '@/lib/storage/signed'
import { normalizeBlockInfo, normalizeDimsCm, type Blocos3D3JobView, type Blocos3D3Phase, type Blocos3D3Result } from './shared'

export const BLOCOS3D3_BUCKET = 'spacenode-media'
const SIGNED_TTL_SECONDS = 60 * 60

/** O que o 3.0 grava em blocos3d_jobs.options. */
export interface Blocos3D3Options {
  v: 3
  engine_key: string
  source_keys: string[]
  image_count: number
  info: unknown
  dims_cm: unknown
  phase?: Blocos3D3Phase
  /** Trava curta de quem está finalizando (ISO). Evita duas abas processando. */
  finalize_lease?: string | null
  result?: {
    detail_key: string | null
    dims: { width: number; depth: number; height: number }
    dims_source: Blocos3D3Result['dimsSource']
    stretch: number
    lite_triangles: number
    detail_triangles: number
    source_triangles: number
    rotated_deg: number
    process_ms: number
  }
  preview_url?: string | null
}

export interface Blocos3D3JobRow {
  id: string
  user_id: string
  status: string
  engine: string
  provider_task_id: string | null
  input_image_url: string | null
  model_glb_key: string | null
  thumbnail_key: string | null
  options: Blocos3D3Options | null
  nodes_cost: number | null
  charged: boolean
  refunded: boolean
  error_message: string | null
  created_at: string
  completed_at: string | null
}

export const BLOCOS3D3_COLUMNS =
  'id, user_id, status, engine, provider_task_id, input_image_url, model_glb_key, thumbnail_key, options, nodes_cost, charged, refunded, error_message, created_at, completed_at'

// A tela só mostra as frases escritas por nós. A mensagem crua do provedor
// fica no banco para o diagnóstico: pode vir em inglês e citar o motor.
const USER_FAILURES = new Set([
  'Bloco sem geração registrada',
  'A geração passou do tempo limite',
  'A geração não devolveu um modelo 3D',
  'Não deu para montar o bloco a partir do modelo gerado',
])

export function userFailureMessage(raw: string | null): string {
  return raw && USER_FAILURES.has(raw) ? raw : 'A geração falhou'
}

export function isV3(options: unknown): options is Blocos3D3Options {
  return !!options && typeof options === 'object' && (options as { v?: unknown }).v === 3
}

export async function toBlocos3D3View(
  admin: SupabaseClient,
  row: Blocos3D3JobRow,
  opts: { includeModels?: boolean } = {},
): Promise<Blocos3D3JobView> {
  const o = (row.options ?? {}) as Partial<Blocos3D3Options>
  const includeModels = opts.includeModels !== false
  const status = row.status === 'completed' || row.status === 'failed' ? row.status : 'processing'

  const [sourceUrl, previewUrl, liteUrl, detailUrl] = await Promise.all([
    row.input_image_url ? signStorageUrl(admin, row.input_image_url).catch(() => null) : Promise.resolve(null),
    row.thumbnail_key ? signStorageKey(admin, BLOCOS3D3_BUCKET, row.thumbnail_key, SIGNED_TTL_SECONDS) : Promise.resolve(null),
    includeModels && row.model_glb_key ? signStorageKey(admin, BLOCOS3D3_BUCKET, row.model_glb_key, SIGNED_TTL_SECONDS) : Promise.resolve(null),
    includeModels && o.result?.detail_key ? signStorageKey(admin, BLOCOS3D3_BUCKET, o.result.detail_key, SIGNED_TTL_SECONDS) : Promise.resolve(null),
  ])

  const r = o.result
  const result: Blocos3D3Result | null = status === 'completed' && r && liteUrl
    ? {
        liteUrl,
        detailUrl,
        dims: r.dims,
        dimsSource: r.dims_source,
        stretched: (r.stretch ?? 1) > 1.25,
        liteTriangles: r.lite_triangles,
        detailTriangles: r.detail_triangles,
      }
    : null

  return {
    id: row.id,
    status,
    phase: status === 'processing' ? (o.phase ?? 'fila') : null,
    createdAt: row.created_at,
    completedAt: row.completed_at,
    errorMessage: status === 'failed' ? userFailureMessage(row.error_message) : null,
    nodesCost: row.nodes_cost ?? 0,
    sourceUrl,
    previewUrl,
    imageCount: o.image_count ?? 1,
    info: normalizeBlockInfo(o.info),
    dimsCm: normalizeDimsCm(o.dims_cm),
    result,
  }
}
