// Renderizar 3.0 — prepara o print e lê o que o painel precisa. Não cobra nodes.
//
// 1. baixa o upload direto (render-source), normaliza (EXIF, sRGB, teto 4096 px)
// 2. hospeda o print normalizado no bucket do SpaceNode (área render3-source)
// 3. lê tipo de projeto + superfícies trocáveis (Gemini Flash, ~US$ 0,001)
//
// A URL devolvida é a que /api/render3 aceita como entrada: ela só confia em
// prints desta área e deste usuário.

import { NextRequest, NextResponse } from 'next/server'
import { getRequestUser } from '@/lib/auth/request-user'
import { createAdminClient } from '@/lib/supabase/admin'
import { canUseRender3 } from '@/lib/render3/access'
import { RENDER3_SOURCE_AREA } from '@/lib/render3/config'
import { readRender3, type Render3Reading } from '@/lib/render3/read'
import { DIRECT_UPLOAD_AREAS, downloadDirectUpload } from '@/lib/storage/direct-upload'
import { normalizeSourceImage } from '@/lib/storage/normalize-image'
import { uploadToStorage } from '@/lib/ai/image-provider'

export const maxDuration = 60

export async function POST(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  const admin = createAdminClient()
  if (!(await canUseRender3(admin, user))) return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })

  let body: { sourceKey?: unknown }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Corpo inválido' }, { status: 400 }) }
  if (typeof body.sourceKey !== 'string') return NextResponse.json({ error: 'Envie a imagem' }, { status: 400 })

  const src = await downloadDirectUpload(admin, DIRECT_UPLOAD_AREAS['render-source'], user.id, {}, body.sourceKey)
  if (!src.ok) return NextResponse.json({ error: src.message }, { status: src.status })

  let normalized
  try { normalized = await normalizeSourceImage(src.buffer) } catch {
    return NextResponse.json({ error: 'Imagem inválida ou corrompida.' }, { status: 400 })
  }

  let inputUrl: string
  try {
    inputUrl = await uploadToStorage(normalized.buffer, normalized.mime, user.id, RENDER3_SOURCE_AREA)
  } catch (err) {
    console.error('[render3/read] upload do print falhou:', err)
    return NextResponse.json({ error: 'Não foi possível preparar a imagem. Tente de novo.' }, { status: 502 })
  }

  // A leitura só monta o painel: se falhar, o usuário segue sem a lista de
  // superfícies (a geração preserva tudo do mesmo jeito).
  let reading: Render3Reading | null = null
  try { reading = await readRender3(inputUrl) } catch (err) {
    console.warn('[render3/read] leitura falhou, seguindo sem superfícies:', String((err as Error)?.message ?? err).slice(0, 200))
  }

  return NextResponse.json({
    inputUrl,
    width: normalized.width,
    height: normalized.height,
    reading: reading ?? { projectType: 'interior', surfaces: [] },
    readingOk: reading !== null,
  })
}
