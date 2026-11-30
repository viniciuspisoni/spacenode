import { NextRequest, NextResponse } from 'next/server'
import { getRequestUser } from '@/lib/auth/request-user'
import { createAdminClient } from '@/lib/supabase/admin'
import { rateLimit } from '@/lib/rate-limit'
import { DIRECT_UPLOAD_AREAS, isValidDirectUploadKey } from '@/lib/storage/direct-upload'
import { readArchitecturalImage } from '@/lib/video/direction/reading'

export const maxDuration = 60

// Animar 3.0 · leitura da imagem. Gratuita, não debita nodes e não grava nada.
// A imagem já subiu direto pro Storage (uploadDirect, área animar-source); a
// visão lê pela chave. Falha da visão devolve a leitura neutra, nunca erro.
export async function POST(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const admin = createAdminClient()
  const rl = await rateLimit(admin, `video-read:${user.id}`, 40, 60)
  if (!rl.allowed) return NextResponse.json({ error: 'Muitas leituras seguidas. Aguarde um momento.' }, { status: 429 })

  const body = await req.json().catch(() => null)
  const sourceKey = typeof body?.sourceKey === 'string' ? body.sourceKey : ''
  const area = DIRECT_UPLOAD_AREAS['animar-source']
  if (!sourceKey || !isValidDirectUploadKey(area, user.id, {}, sourceKey)) {
    return NextResponse.json({ error: 'Imagem inválida' }, { status: 400 })
  }

  const { data } = admin.storage.from(area.bucket).getPublicUrl(sourceKey)
  const reading = await readArchitecturalImage(data.publicUrl)
  return NextResponse.json({ reading })
}
