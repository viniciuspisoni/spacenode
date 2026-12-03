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

export const maxDuration = 60

export async function POST(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  const admin = createAdminClient()
  if (!(await canUseEdit3(admin, user))) return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })

  let body: { sourceKey?: unknown }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Corpo inválido' }, { status: 400 }) }
  if (typeof body.sourceKey !== 'string') return NextResponse.json({ error: 'Envie a imagem' }, { status: 400 })

  const src = await downloadDirectUpload(admin, DIRECT_UPLOAD_AREAS['render-source'], user.id, {}, body.sourceKey)
  if (!src.ok) return NextResponse.json({ error: src.message }, { status: src.status })

  let normalized
  try { normalized = await normalizeSourceImage(src.buffer) } catch {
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
