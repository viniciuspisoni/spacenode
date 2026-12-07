// Renderizar clássico — lê se o print é interior ou exterior. Não cobra nodes.
//
// O client manda uma cópia pequena do print (JPEG ~768 px, data URL) assim que
// a imagem entra; o original continua subindo só no Gerar. Qualquer falha
// devolve "unknown" e a tela segue com o tipo que já estava marcado.

import { NextRequest, NextResponse } from 'next/server'
import { getRequestUser } from '@/lib/auth/request-user'
import { readProjectType } from '@/lib/render/read-type'

export const maxDuration = 30

/** Teto da cópia pequena (~768 px em JPEG fica bem abaixo disso). */
const MAX_BASE64_CHARS = 1_500_000
const DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/

export async function POST(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  let body: { image?: unknown }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Corpo inválido' }, { status: 400 }) }
  const m = typeof body.image === 'string' ? DATA_URL.exec(body.image) : null
  if (!m) return NextResponse.json({ error: 'Envie a imagem' }, { status: 400 })
  if (m[2].length > MAX_BASE64_CHARS) return NextResponse.json({ error: 'Imagem grande demais' }, { status: 413 })

  try {
    return NextResponse.json({ projectType: await readProjectType(m[2], m[1]) })
  } catch (err) {
    console.warn('[generate/read-type] leitura falhou:', String((err as Error)?.message ?? err).slice(0, 200))
    return NextResponse.json({ projectType: 'unknown' })
  }
}
