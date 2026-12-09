// Ampliar 3.0 · origem vinda de um render do próprio usuário. SERVER-ONLY.
//
// O botão "Ampliar 4K / 8K" do Renderizar 3.0 manda o id do render, não a
// imagem: o servidor lê a linha de renders (só do próprio usuário, só
// concluída) e baixa a saída direto do nosso Storage. Assim o navegador não
// baixa nem reenvia um PNG de 2K (~5 MB de subida), e a rota nunca busca URL
// vinda do cliente: a URL é a que nós gravamos em output_url, e ainda passa
// pela allowlist de fetchStorageBytes (Storage do projeto ou CDN do fal).

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchStorageBytes } from '@/lib/storage/fetch'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isRenderId(v: unknown): v is string {
  return typeof v === 'string' && UUID.test(v)
}

export function sniffImageMime(b: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (b.length >= 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return 'image/png'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  return null
}

export type RenderSourceResult =
  | { ok: true; buffer: Buffer; mime: string; name: string }
  | { ok: false; status: number; message: string }

type FetchBytes = typeof fetchStorageBytes

export async function loadRenderSource(
  admin: SupabaseClient,
  userId: string,
  renderId: string,
  fetchBytes: FetchBytes = fetchStorageBytes,
): Promise<RenderSourceResult> {
  if (!isRenderId(renderId)) return { ok: false, status: 400, message: 'Render inválido.' }

  const { data, error } = await admin.from('renders')
    .select('id, output_url')
    .eq('id', renderId)
    .eq('user_id', userId)
    .eq('status', 'completed')
    .maybeSingle()
  const url = (data as { output_url?: unknown } | null)?.output_url
  if (error || typeof url !== 'string' || !url) {
    return { ok: false, status: 404, message: 'Não encontramos este render. Envie a imagem pelo Ampliar.' }
  }

  try {
    const { buffer } = await fetchBytes(url)
    // Pelos bytes, não pelo content-type: o CDN pode responder octet-stream.
    const mime = sniffImageMime(buffer)
    if (!mime) throw new Error('arquivo não é PNG, JPEG nem WebP')
    const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png'
    return { ok: true, buffer, mime, name: `render-${renderId}.${ext}` }
  } catch (err) {
    console.warn('[upscale3] download do render falhou:', String((err as Error)?.message ?? err).slice(0, 200))
    return { ok: false, status: 502, message: 'Não conseguimos abrir este render agora. Tente de novo.' }
  }
}
