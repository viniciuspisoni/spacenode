// Nome e link de download de uma geração (client-safe). O painel de detalhes e
// os cartões da grade usam o MESMO nome: baixar pelo cartão ou pelo painel dá
// o mesmo arquivo.
//
// O download passa sempre pelo proxy /api/download (Content-Disposition:
// attachment) — nenhuma ação do Histórico abre página externa.

/** Extensão real do arquivo pela URL (ignora a query da URL assinada). */
export function fileExtension(url: string, isVideo: boolean): string {
  let path = url
  try { path = new URL(url, 'https://x').pathname } catch { /* URL relativa: usa como veio */ }
  const m = /\.(jpe?g|png|webp|mp4|mov|webm)$/i.exec(path)
  if (m) return m[1].toLowerCase().replace('jpeg', 'jpg')
  return isVideo ? 'mp4' : 'jpg'
}

export function slugify(v: string): string {
  return v.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'geracao'
}

/** "spacenode-renderizar-3-0-1a2b3c4d.png" */
export function downloadFilename(label: string, id: string, url: string, isVideo = false): string {
  return `spacenode-${slugify(label)}-${id.slice(0, 8)}.${fileExtension(url, isVideo)}`
}

export function downloadHref(url: string | null | undefined, label: string, id: string, isVideo = false): string | null {
  if (!url) return null
  return `/api/download?url=${encodeURIComponent(url)}&filename=${encodeURIComponent(downloadFilename(label, id, url, isVideo))}`
}
