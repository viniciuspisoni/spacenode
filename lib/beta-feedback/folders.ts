// Pastas do Histórico como projetos do check-in. Server-only (admin client).
// As pastas são por pessoa (render_folders.user_id) e cada imagem aponta para a
// sua em renders.folder_id. Subpasta aparece como "Pasta / Subpasta".

import type { SupabaseClient } from '@supabase/supabase-js'

const DAY_MS = 24 * 60 * 60 * 1000

export type ProjectFolder = {
  id: string
  name: string
  /** Imagens concluídas nesta pasta dentro do período do check-in. */
  imagesPeriod: number
}

type FolderRow = { id: string; name: string; parent_id: string | null; user_id?: string }

const fullName = (f: FolderRow, byId: Map<string, FolderRow>) => {
  const parent = f.parent_id ? byId.get(f.parent_id) : undefined
  return parent ? `${parent.name} / ${f.name}` : f.name
}

/** Pastas da pessoa, as com mais imagens no período primeiro. Falha = lista vazia (fica o nome digitado). */
export async function loadProjectFolders(admin: SupabaseClient, userId: string, periodDays: number): Promise<ProjectFolder[]> {
  try {
    const since = new Date(Date.now() - periodDays * DAY_MS).toISOString()
    const [foldersRes, rendersRes] = await Promise.all([
      admin.from('render_folders').select('id, name, parent_id').eq('user_id', userId).order('created_at', { ascending: false }).limit(300),
      admin.from('renders').select('folder_id').eq('user_id', userId).eq('status', 'completed')
        .not('folder_id', 'is', null).gte('created_at', since).limit(5000),
    ])
    if (foldersRes.error || !foldersRes.data) return []
    const folders = foldersRes.data as FolderRow[]
    const byId = new Map(folders.map(f => [f.id, f]))
    const counts = new Map<string, number>()
    for (const r of (rendersRes.data ?? []) as { folder_id: string }[]) counts.set(r.folder_id, (counts.get(r.folder_id) ?? 0) + 1)
    // Empate no período: a pasta mais nova primeiro (a ordem da consulta).
    const order = new Map(folders.map((f, i) => [f.id, i]))
    return folders
      .map(f => ({ id: f.id, name: fullName(f, byId), imagesPeriod: counts.get(f.id) ?? 0 }))
      .sort((a, b) => b.imagesPeriod - a.imagesPeriod || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
  } catch {
    return []
  }
}

/** A pasta do check-in, conferida: precisa ser da pessoa. Devolve o nome e as contagens. */
export async function resolveProjectFolder(
  admin: SupabaseClient,
  userId: string,
  folderId: string,
  periodDays: number,
): Promise<{ id: string; name: string; imagesPeriod: number; imagesTotal: number } | null> {
  const { data, error } = await admin.from('render_folders').select('id, name, parent_id, user_id').eq('id', folderId).maybeSingle()
  if (error) throw error
  const folder = data as FolderRow | null
  if (!folder || folder.user_id !== userId) return null

  let parent: FolderRow | undefined
  if (folder.parent_id) {
    const { data: p } = await admin.from('render_folders').select('id, name, parent_id').eq('id', folder.parent_id).maybeSingle()
    parent = (p as FolderRow | null) ?? undefined
  }
  const since = new Date(Date.now() - periodDays * DAY_MS).toISOString()
  const [period, total] = await Promise.all([
    admin.from('renders').select('*', { count: 'exact', head: true }).eq('folder_id', folderId).eq('status', 'completed').gte('created_at', since),
    admin.from('renders').select('*', { count: 'exact', head: true }).eq('folder_id', folderId).eq('status', 'completed'),
  ])
  return {
    id: folder.id,
    name: fullName(folder, new Map(parent ? [[parent.id, parent]] : [])),
    imagesPeriod: period.count ?? 0,
    imagesTotal: total.count ?? 0,
  }
}
