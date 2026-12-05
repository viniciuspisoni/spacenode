// Formas que as listagens do Histórico entregam ao browser (client-safe).
// Projeções EXPLÍCITAS: nada de prompt final, fal_request_id, endpoint de
// provider ou log técnico — o painel de detalhes busca o resto sob demanda
// (/api/history/detail), já redigido.

import type { Blocos3DJobView } from '@/lib/blocos3d/types'
import type { HistoryTab } from './filters'

/** Espelho de RENDER_LIST_COLUMNS (lib/history/redact.ts). */
export interface RenderItem {
  id: string
  user_id?: string | null
  input_url: string
  output_url: string | null
  /** Derivado WebP ~1600px do master (grade); download e detalhe usam o master. */
  preview_url?: string | null
  ambient: string
  style: string
  lighting: string
  status: string
  cost_credits: number
  nodes_charged?: number | null
  resolution?: string | null
  engine?: string | null
  folder_id?: string | null
  created_at: string
}

/** Edição do editor v1 (`edits`) ou do Editar V3 (`edit_v3_jobs`), no mesmo
 *  vocabulário. engine já chega como label de produto. */
export interface EditItem {
  id: string
  user_id: string | null
  source_image_url: string | null
  result_image_url: string | null
  prompt: string
  quality: string
  nodes_cost: number | null
  engine: string | null
  created_at: string
}

export interface VistaItem {
  id: string
  space_id: string
  user_id: string
  image_url: string | null
  axis_label: string | null
  quality: string
  is_edited: boolean
  created_at: string
}

export interface FinalizeExportItem {
  id: string
  project_id: string | null
  project_name: string | null
  png_url: string | null
  format: string
  width: number | null
  height: number | null
  created_at: string
}

export type Blocos3DItem = Blocos3DJobView

export interface HistoryItemByTab {
  renders:   RenderItem
  edits:     EditItem
  vistas:    VistaItem
  finalizar: FinalizeExportItem
  blocos3d:  Blocos3DItem
}

export type AnyHistoryItem = HistoryItemByTab[HistoryTab]

/** Data de criação de qualquer item (Blocos 3D usa camelCase). */
export function itemCreatedAt(item: AnyHistoryItem): string {
  return 'createdAt' in item ? item.createdAt : item.created_at
}

/** Resposta de /api/history/list. */
export interface HistoryListResponse<T = AnyHistoryItem> {
  items: T[]
  /** created_at do último item — passa como ?cursor= na próxima página. null = acabou. */
  nextCursor: string | null
  /** Total do recorte (só na primeira página, com ?total=1). */
  total: number | null
}

/** Resposta de /api/history/periods. */
export interface HistoryPeriodsResponse {
  /** 'AAAA-MM-DD' (no fuso pedido) → quantidade. */
  days: Record<string, number>
  total: number
  /** true quando o recorte passou do teto de leitura e as contagens são parciais. */
  partial: boolean
}
