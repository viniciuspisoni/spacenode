// ── Imagem de partida das execuções 3.0 (server-only) ────────────────────────
//
// As rotas do 3.0 só confiam em arquivos das próprias áreas do Storage:
//   • /api/render3 aceita um print em `{uid}/render3-source/` (o que a
//     /api/render3/read hospeda depois de normalizar);
//   • /api/upscale3 consome uma key do upload direto em `{uid}/upscale/source/`.
// Quando o Nodi executa a partir de uma geração do usuário ou do print anexado
// ao chat, a imagem é copiada para a área certa ANTES da chamada. Nada é
// cobrado aqui: se a cópia falhar, a rota nem é chamada.
//
// A URL de origem vem de uma intent assinada pelo servidor (resolvida da linha
// do próprio usuário), nunca do modelo; o download ainda passa pela allowlist
// anti-SSRF de fetchStorageBytes.

import type { SupabaseClient } from '@supabase/supabase-js'
import { uploadToStorage } from '@/lib/ai/image-provider'
import { RENDER3_SOURCE_AREA } from '@/lib/render3/config'
import { DIRECT_UPLOAD_AREAS, buildDirectUploadKey } from '@/lib/storage/direct-upload'
import { fetchStorageBytes } from '@/lib/storage/fetch'
import { normalizeSourceImage } from '@/lib/storage/normalize-image'

/**
 * Normaliza (EXIF, sRGB, teto 4096 px, como a /api/render3/read) e hospeda o
 * print em render3-source. Devolve a URL que a /api/render3 aceita. Sem a
 * leitura do Gemini da read: o tipo de projeto já vem da proposta.
 */
export async function stageRender3Source(userId: string, sourceUrl: string): Promise<string> {
  const { buffer } = await fetchStorageBytes(sourceUrl)
  const normalized = await normalizeSourceImage(buffer)
  return uploadToStorage(normalized.buffer, normalized.mime, userId, RENDER3_SOURCE_AREA)
}

/**
 * Copia a imagem para a área de upload direto do Ampliar e devolve a key que a
 * /api/upscale3 consome. Teto de bytes = o da área (15 MB), para não
 * recomprimir o que já cabe; acima de 4096 px a rota recusaria de qualquer
 * jeito, então a normalização reduz antes (mesmo teto do Ampliar 3.0).
 */
export async function stageUpscale3Source(
  admin: SupabaseClient,
  userId: string,
  sourceUrl: string,
): Promise<string> {
  const area = DIRECT_UPLOAD_AREAS['upscale-source']
  const { buffer } = await fetchStorageBytes(sourceUrl)
  const normalized = await normalizeSourceImage(buffer, { maxBytes: area.maxBytes })
  const key = buildDirectUploadKey(area, userId, {}, normalized.mime)
  if (!key) throw new Error('formato não aceito pelo Ampliar')
  const { error } = await admin.storage.from(area.bucket).upload(key, normalized.buffer, {
    contentType: normalized.mime,
    upsert: false,
  })
  if (error) throw new Error(`cópia para o Ampliar falhou: ${error.message}`)
  return key
}
