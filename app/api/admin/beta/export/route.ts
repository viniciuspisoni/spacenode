// GET /api/admin/beta/export?ficha=geral|projeto — as fichas em CSV (uma linha
// por envio). Sem ?ficha, a geral. Só staff; 404 para os outros.

import { NextRequest, NextResponse } from 'next/server'
import { staffOr404 } from '@/lib/marketing/api'
import { loadBetaAdmin } from '@/lib/beta-feedback/admin'
import { FORMS, isFormId } from '@/lib/beta-feedback/forms'
import { feedbackCsv } from '@/lib/beta-feedback/summary'

export async function GET(req: NextRequest) {
  const gate = await staffOr404()
  if (!gate.ok) return gate.res
  const param = req.nextUrl.searchParams.get('ficha') ?? 'geral'
  if (!isFormId(param)) return NextResponse.json({ error: 'Ficha desconhecida.' }, { status: 400 })
  const form = FORMS[param]

  const data = await loadBetaAdmin(gate.ctx.admin)
  if (!data.ready) return NextResponse.json({ error: 'As tabelas do beta ainda não existem.' }, { status: 503 })

  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())
  return new NextResponse(feedbackCsv(form, data.rows, data.people, data.teamNames), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="spacenode-beta-${form.id}-${day}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  })
}
