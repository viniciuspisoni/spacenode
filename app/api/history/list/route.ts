import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { getRequestAuthContext } from '@/lib/auth/request-user'
import { historyReadClient, requestedScope, resolveHistoryScope } from '@/lib/history/scope'
import { isHistoryTab, isIsoInstant, parseFilters } from '@/lib/history/filters'
import { HistoryListError, listHistoryTab, type ListCtx } from '@/lib/history/lists'

// GET /api/history/list?tab=renders|edits|vistas|finalizar|blocos3d
//   &cursor=<created_at do último item>   próxima página (na ordem pedida)
//   &total=1                              conta o recorte (só sem cursor)
//   &scope=office                         histórico do escritório (se puder)
//   &order, from, to, q, folder, module, type, engine, author — lib/history/filters.ts
//
// A porta única da tela do Histórico. As rotas antigas (/api/renders/list,
// /api/edits, /api/vistas/list) continuam como estavam: o plugin SketchUp e os
// modais de importação dependem delas sem filtro nenhum.

export async function GET(req: NextRequest) {
  const { user, supabase } = await getRequestAuthContext(req)
  if (!user || !supabase) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const params = req.nextUrl.searchParams
  const tab = params.get('tab') ?? 'renders'
  if (!isHistoryTab(tab)) return NextResponse.json({ error: 'Aba inválida' }, { status: 400 })

  const cursor = params.get('cursor')
  if (cursor && !isIsoInstant(cursor)) return NextResponse.json({ error: 'cursor inválido' }, { status: 400 })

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
    const page = await listHistoryTab(tab, ctx, parseFilters(params), {
      cursor,
      limit: Number(params.get('limit')) || undefined,
      withTotal: params.get('total') === '1',
    })
    return NextResponse.json(page, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (err) {
    // Só código e mensagem do PostgREST no log — nada de linha de usuário.
    if (err instanceof HistoryListError) console.error(err.message)
    else console.error('[history/list]', tab, String((err as Error)?.message ?? err).slice(0, 300))
    return NextResponse.json({ error: 'Não deu para carregar o histórico. Tente de novo.' }, { status: 500 })
  }
}
