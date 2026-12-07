import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { getRequestAuthContext } from '@/lib/auth/request-user'
import { historyReadClient, requestedScope, resolveHistoryScope } from '@/lib/history/scope'
import { isHistoryTab, parseFilters, zonedDayKeyFormatter } from '@/lib/history/filters'
import { HistoryListError, periodDayCounts, type ListCtx } from '@/lib/history/lists'

// GET /api/history/periods?tab=…&tz=America/Sao_Paulo&scope=office + filtros
//
// Quantas gerações há em cada dia do recorte (todos os filtros menos o
// período), no fuso de quem pediu. A tela soma por mês e por ano para montar o
// filtro de período — ano, mês e dia apagados quando não há nada neles.

export async function GET(req: NextRequest) {
  const { user, supabase } = await getRequestAuthContext(req)
  if (!user || !supabase) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const params = req.nextUrl.searchParams
  const tab = params.get('tab') ?? 'renders'
  if (!isHistoryTab(tab)) return NextResponse.json({ error: 'Aba inválida' }, { status: 400 })

  const admin = createAdminClient()
  const scope = await resolveHistoryScope(admin, user.id, requestedScope(params))
  const ctx: ListCtx = {
    scope,
    readSb: historyReadClient(scope, supabase as SupabaseClient, admin),
    session: supabase as SupabaseClient,
    admin,
    userId: user.id,
  }

  try {
    const res = await periodDayCounts(tab, ctx, parseFilters(params), zonedDayKeyFormatter(params.get('tz')))
    return NextResponse.json(res, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (err) {
    if (err instanceof HistoryListError) console.error(err.message)
    else console.error('[history/periods]', tab, String((err as Error)?.message ?? err).slice(0, 300))
    return NextResponse.json({ error: 'Não deu para montar o calendário.' }, { status: 500 })
  }
}
