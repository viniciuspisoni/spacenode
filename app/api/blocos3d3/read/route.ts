// POST /api/blocos3d3/read — leitura da foto da frente, antes de cobrar.
//
// Body { key } (upload direto na área blocos3d-source). Devolve a ficha que a
// tela mostra para o usuário conferir: nome, categoria, medidas prováveis e um
// aviso quando a foto vai dar um bloco ruim. Grátis para o usuário (~US$ 0,001
// para nós); falha da leitura devolve a ficha neutra, nunca erro.

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { DIRECT_UPLOAD_AREAS, verifyDirectUpload } from '@/lib/storage/direct-upload'
import { signStorageKey } from '@/lib/storage/signed'
import { canUseBlocos3D3 } from '@/lib/blocos3d3/access'
import { fallbackReading, readBlockPhoto } from '@/lib/blocos3d3/reading'

export const maxDuration = 60

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const admin = createAdminClient()
  if (!(await canUseBlocos3D3(admin, user))) return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })

  const body = await req.json().catch(() => null) as { key?: unknown } | null
  const key = typeof body?.key === 'string' ? body.key : ''
  if (!key) return NextResponse.json({ error: 'Foto obrigatória' }, { status: 400 })

  const area = DIRECT_UPLOAD_AREAS['blocos3d-source']
  const verified = await verifyDirectUpload(admin, area, user.id, {}, key)
  if (!verified.ok) return NextResponse.json({ error: verified.message }, { status: verified.status })

  const url = await signStorageKey(admin, area.bucket, key, 10 * 60)
  if (!url) return NextResponse.json({ reading: fallbackReading(), failed: true })

  try {
    return NextResponse.json({ reading: await readBlockPhoto(url) })
  } catch (err) {
    console.warn('[blocos3d3/read] leitura falhou (segue com a ficha neutra):', (err as Error)?.message ?? err)
    return NextResponse.json({ reading: fallbackReading(), failed: true })
  }
}
