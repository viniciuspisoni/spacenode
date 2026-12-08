// GET /api/admin/beta/export — todas as fichas em CSV (uma linha por envio).
// Só staff; 404 para os outros.

import { NextResponse } from 'next/server'
import { staffOr404 } from '@/lib/marketing/api'
import { loadBetaAdmin } from '@/lib/beta-feedback/admin'
import { betaFeedbackCsv } from '@/lib/beta-feedback/summary'

export async function GET() {
  const gate = await staffOr404()
  if (!gate.ok) return gate.res
  const data = await loadBetaAdmin(gate.ctx.admin)
  if (!data.ready) return NextResponse.json({ error: 'As tabelas do beta ainda não existem.' }, { status: 503 })

  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())
  return new NextResponse(betaFeedbackCsv(data.rows, data.people), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="spacenode-beta-feedback-${day}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  })
}
