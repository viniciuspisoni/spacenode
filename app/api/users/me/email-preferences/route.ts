// Escolha de novidades e ofertas por e-mail da conta logada: cadastro, Conta e
// a pergunta do Dashboard. Mesmas defesas da rota de contato: só a mesma
// origem, JSON pequeno, a identidade vem da sessão e o corpo só pode trazer
// escolha, versão do texto e de onde veio (lib/email/consent.ts).

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseEmailPreferenceInput } from '@/lib/email/consent'
import { saveEmailPreference } from '@/lib/email/preferences'

export async function PUT(request: NextRequest) {
  if (request.headers.get('origin') !== new URL(request.url).origin) {
    return NextResponse.json({ error: 'Origem não permitida.' }, { status: 403 })
  }
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return NextResponse.json({ error: 'Formato inválido.' }, { status: 415 })
  }
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: 'Entre novamente para salvar.' }, { status: 401 })

  let input
  try {
    const text = await request.text()
    if (text.length > 512) return NextResponse.json({ error: 'Dados inválidos.' }, { status: 413 })
    input = parseEmailPreferenceInput(JSON.parse(text))
  } catch {
    return NextResponse.json({ error: 'Dados inválidos.' }, { status: 400 })
  }
  if (!input) return NextResponse.json({ error: 'Dados inválidos.' }, { status: 400 })

  const saved = await saveEmailPreference(createAdminClient(), user.id, {
    optIn: input.marketing_opt_in, source: input.source, noticeVersion: input.notice_version,
  })
  if (!saved) return NextResponse.json({ error: 'Não foi possível salvar. Tente novamente.' }, { status: 503 })
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
}
