// Planta Humanizada 3.0 — prepara a planta e lê o que a tela precisa. Não cobra.
//
// 1. baixa o upload direto (render-source), normaliza (EXIF, sRGB, teto de
//    PLAN3_SOURCE_MAX_SIDE) e achata sobre BRANCO em PNG: export de CAD com
//    fundo transparente tem RGB preto por baixo e chegaria ao motor como uma
//    planta preta. PNG porque JPEG borra traço fino
// 2. hospeda no bucket do SpaceNode (área plan3-source): /api/plan3 só aceita
//    plantas desta área e deste usuário
// 3. lê tipo de projeto, ambientes com nome e posição, nomes já impressos e
//    área externa (Gemini Flash, ~US$ 0,002). Falha na leitura não bloqueia:
//    a tela segue sem a lista de ambientes e a geração usa o prompt genérico.

import { NextRequest, NextResponse } from 'next/server'
import sharp from 'sharp'
import { getRequestUser } from '@/lib/auth/request-user'
import { createAdminClient } from '@/lib/supabase/admin'
import { canUsePlan3 } from '@/lib/plan3/access'
import { PLAN3_SOURCE_AREA, PLAN3_SOURCE_MAX_SIDE } from '@/lib/plan3/config'
import { readPlan3 } from '@/lib/plan3/read'
import type { Plan3Reading } from '@/lib/plan3/vocab'
import { DIRECT_UPLOAD_AREAS, downloadDirectUpload } from '@/lib/storage/direct-upload'
import { normalizeSourceImage } from '@/lib/storage/normalize-image'
import { uploadToStorage } from '@/lib/ai/image-provider'

export const maxDuration = 60

export async function POST(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  const admin = createAdminClient()
  if (!(await canUsePlan3(admin, user))) return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })

  let body: { sourceKey?: unknown }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Corpo inválido' }, { status: 400 }) }
  if (typeof body.sourceKey !== 'string') return NextResponse.json({ error: 'Envie a planta' }, { status: 400 })

  const src = await downloadDirectUpload(admin, DIRECT_UPLOAD_AREAS['render-source'], user.id, {}, body.sourceKey)
  if (!src.ok) return NextResponse.json({ error: src.message }, { status: src.status })

  let png: Buffer
  let width: number
  let height: number
  try {
    const normalized = await normalizeSourceImage(src.buffer, { maxLongSide: PLAN3_SOURCE_MAX_SIDE })
    const out = await sharp(normalized.buffer)
      .flatten({ background: '#ffffff' })
      .png({ compressionLevel: 9 })
      .toBuffer({ resolveWithObject: true })
    png = out.data
    width = out.info.width
    height = out.info.height
  } catch {
    return NextResponse.json({ error: 'Imagem inválida ou corrompida.' }, { status: 400 })
  }

  let inputUrl: string
  try {
    inputUrl = await uploadToStorage(png, 'image/png', user.id, PLAN3_SOURCE_AREA)
  } catch (err) {
    console.error('[plan3/read] upload da planta falhou:', err)
    return NextResponse.json({ error: 'Não foi possível preparar a planta. Tente de novo.' }, { status: 502 })
  }

  let reading: Plan3Reading | null = null
  try { reading = await readPlan3(inputUrl) } catch (err) {
    console.warn('[plan3/read] leitura falhou, seguindo sem ambientes:', String((err as Error)?.message ?? err).slice(0, 200))
  }

  return NextResponse.json({
    inputUrl,
    width,
    height,
    reading: reading ?? { projectType: 'apartamento', rooms: [], hasPrintedLabels: false, hasOutdoor: false },
    readingOk: reading !== null,
  })
}
