// Editar 3.0 — prepara a imagem enviada. Não cobra nodes.
//
// 1. baixa o upload direto (área render-source, a mesma do Renderizar 3.0)
// 2. normaliza (EXIF, sRGB, teto 4096 px)
// 3. hospeda no bucket do SpaceNode, área edit3-source
//
// A URL devolvida é a única que /api/edit3/plan e /api/edit3 aceitam como
// base, além dos resultados do próprio Editar 3.0 (edições encadeadas).

import { NextRequest, NextResponse } from 'next/server'
import { getRequestUser } from '@/lib/auth/request-user'
import { createAdminClient } from '@/lib/supabase/admin'
import { canUseEdit3 } from '@/lib/edit3/access'
import { EDIT3_SOURCE_AREA } from '@/lib/edit3/config'
import { DIRECT_UPLOAD_AREAS, downloadDirectUpload } from '@/lib/storage/direct-upload'
import { normalizeSourceImage } from '@/lib/storage/normalize-image'
import { uploadToStorage } from '@/lib/ai/image-provider'
import { assertSafeFetchUrl, fetchStorageBuffer } from '@/lib/storage/fetch'

export const maxDuration = 60

function sourceUrlAllowed(url: string, userId: string): boolean {
  try { assertSafeFetchUrl(url) } catch { return false }
  if (url.startsWith('data:')) return false
  const host = new URL(url).host.toLowerCase()
  if (host === 'fal.media' || host.endsWith('.fal.media')) return true
  return url.includes(`/space-mestres/${userId}/`)
}

export async function POST(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  const admin = createAdminClient()
  if (!(await canUseEdit3(admin, user))) return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })

  let body: { sourceKey?: unknown; sourceUrl?: unknown }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Corpo inválido' }, { status: 400 }) }

  let buffer: Buffer
  if (typeof body.sourceKey === 'string') {
    const src = await downloadDirectUpload(admin, DIRECT_UPLOAD_AREAS['render-source'], user.id, {}, body.sourceKey)
    if (!src.ok) return NextResponse.json({ error: src.message }, { status: src.status })
    buffer = src.buffer
  } else if (typeof body.sourceUrl === 'string') {
    // Vindo do Histórico (?source=): imagem já hospedada. Só aceita o Storage
    // do SpaceNode na pasta DESTE usuário, ou o CDN da fal (renders antigos).
    if (!sourceUrlAllowed(body.sourceUrl, user.id)) {
      return NextResponse.json({ error: 'Não foi possível abrir esta imagem aqui. Envie o arquivo.' }, { status: 400 })
    }
    try { buffer = await fetchStorageBuffer(body.sourceUrl) } catch {
      return NextResponse.json({ error: 'Não foi possível baixar a imagem. Envie o arquivo.' }, { status: 502 })
    }
  } else {
    return NextResponse.json({ error: 'Envie a imagem' }, { status: 400 })
  }

  let normalized
  try { normalized = await normalizeSourceImage(buffer) } catch {
    return NextResponse.json({ error: 'Imagem inválida ou corrompida.' }, { status: 400 })
  }

  try {
    const inputUrl = await uploadToStorage(normalized.buffer, normalized.mime, user.id, EDIT3_SOURCE_AREA)
    return NextResponse.json({ inputUrl, width: normalized.width, height: normalized.height })
  } catch (err) {
    console.error('[edit3/prepare] upload falhou:', err)
    return NextResponse.json({ error: 'Não foi possível preparar a imagem. Tente de novo.' }, { status: 502 })
  }
}
