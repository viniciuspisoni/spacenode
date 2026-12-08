// Pastas do Histórico como projetos do check-in. Server-only (admin client).
// As pastas são por pessoa (render_folders.user_id) e cada imagem aponta para a
// sua em renders.folder_id. Subpasta aparece como "Pasta / Subpasta".
//
// Quem responde pela equipe ativada vê as pastas de todos os membros ativos dela,
// com o primeiro nome de quem é a pasta: assim a equipe inteira aponta para a
// mesma pasta do projeto, mesmo quem não organiza nada no próprio Histórico.

import type { SupabaseClient } from '@supabase/supabase-js'

const DAY_MS = 24 * 60 * 60 * 1000
const MAX_FOLDERS = 500
const MAX_MEMBERS = 100
const MAX_RENDERS = 10_000

export type ProjectFolder = {
  id: string
  name: string
  /** Imagens concluídas nesta pasta dentro do período do check-in. */
  imagesPeriod: number
  /** Primeiro nome de quem é a pasta, quando é de outra pessoa da equipe (null = da própria pessoa). */
  owner: string | null
}

type FolderRow = { id: string; name: string; parent_id: string | null; user_id: string }

const fullName = (f: Pick<FolderRow, 'name' | 'parent_id'>, byId: Map<string, Pick<FolderRow, 'name'>>) => {
  const parent = f.parent_id ? byId.get(f.parent_id) : undefined
  return parent ? `${parent.name} / ${f.name}` : f.name
}

const firstName = (full: string | null | undefined) => full?.trim().split(/\s+/)[0] || 'Alguém da equipe'

/** Membros ativos da equipe. */
async function teamMemberIds(admin: SupabaseClient, workspaceId: string): Promise<string[]> {
  const { data, error } = await admin
    .from('workspace_members')
    .select('user_id')
    .eq('workspace_id', workspaceId)
    .eq('status', 'active')
    .limit(MAX_MEMBERS)
  if (error) throw error
  return ((data ?? []) as { user_id: string }[]).map(m => m.user_id)
}

/**
 * Pastas do check-in, as com mais imagens no período primeiro. Sem equipe, só as
 * da pessoa; com equipe, as de todos os membros ativos. Falha = lista vazia (fica
 * o nome digitado).
 */
export async function loadProjectFolders(
  admin: SupabaseClient,
  userId: string,
  periodDays: number,
  teamId: string | null = null,
): Promise<ProjectFolder[]> {
  try {
    const owners = teamId ? [...new Set([userId, ...await teamMemberIds(admin, teamId)])] : [userId]
    const others = owners.filter(id => id !== userId)
    const since = new Date(Date.now() - periodDays * DAY_MS).toISOString()
    const [foldersRes, rendersRes, profilesRes] = await Promise.all([
      admin.from('render_folders').select('id, name, parent_id, user_id').in('user_id', owners)
        .order('created_at', { ascending: false }).limit(MAX_FOLDERS),
      admin.from('renders').select('folder_id').in('user_id', owners).eq('status', 'completed')
        .not('folder_id', 'is', null).gte('created_at', since).limit(MAX_RENDERS),
      others.length
        ? admin.from('profiles').select('id, full_name').in('id', others)
        : Promise.resolve({ data: [], error: null }),
    ])
    if (foldersRes.error || !foldersRes.data) return []
    const folders = foldersRes.data as FolderRow[]
    const byId = new Map(folders.map(f => [f.id, f]))
    const counts = new Map<string, number>()
    for (const r of (rendersRes.data ?? []) as { folder_id: string }[]) counts.set(r.folder_id, (counts.get(r.folder_id) ?? 0) + 1)
    const names = new Map(((profilesRes.data ?? []) as { id: string; full_name: string | null }[]).map(p => [p.id, p.full_name]))
    // Empate no período: as pastas da própria pessoa primeiro, depois a mais nova (a ordem da consulta).
    const order = new Map(folders.map((f, i) => [f.id, i]))
    return folders
      .map(f => ({
        id: f.id,
        name: fullName(f, byId),
        imagesPeriod: counts.get(f.id) ?? 0,
        owner: f.user_id === userId ? null : firstName(names.get(f.user_id)),
      }))
      .sort((a, b) =>
        b.imagesPeriod - a.imagesPeriod
        || Number(a.owner !== null) - Number(b.owner !== null)
        || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
  } catch {
    return []
  }
}

/**
 * A pasta do check-in, conferida: precisa ser da pessoa ou, se ela responde pela
 * equipe, de um membro ativo dela. Devolve o nome e as contagens.
 */
export async function resolveProjectFolder(
  admin: SupabaseClient,
  userId: string,
  folderId: string,
  periodDays: number,
  teamId: string | null = null,
): Promise<{ id: string; name: string; imagesPeriod: number; imagesTotal: number } | null> {
  const { data, error } = await admin.from('render_folders').select('id, name, parent_id, user_id').eq('id', folderId).maybeSingle()
  if (error) throw error
  const folder = data as FolderRow | null
  if (!folder) return null
  if (folder.user_id !== userId) {
    if (!teamId) return null
    const { data: member, error: memberError } = await admin
      .from('workspace_members')
      .select('user_id')
      .eq('workspace_id', teamId)
      .eq('user_id', folder.user_id)
      .eq('status', 'active')
      .maybeSingle()
    if (memberError) throw memberError
    if (!member) return null
  }

  let parent: Pick<FolderRow, 'id' | 'name'> | undefined
  if (folder.parent_id) {
    const { data: p } = await admin.from('render_folders').select('id, name').eq('id', folder.parent_id).maybeSingle()
    parent = (p as Pick<FolderRow, 'id' | 'name'> | null) ?? undefined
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
