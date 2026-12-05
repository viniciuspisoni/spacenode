// GET /api/users/me/retrospectiva — os números do ano para os cartões da retrospectiva
// do dashboard. Só é chamada quando os cartões abrem, não em toda visita ao /app.

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { signRows } from '@/lib/storage/signed'
import { RETRO_YEAR, computeRetrospectiva, isShowable, retroStart, type RetroRow } from '@/lib/retrospectiva'

const PAGE = 1000 // teto de linhas por consulta no PostgREST do Supabase
const MAX_PAGES = 20

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const rows: RetroRow[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await supabase.from('renders')
      .select('created_at, ambient, cost_credits, output_url')
      .eq('user_id', user.id)
      .eq('status', 'completed')
      .gte('created_at', retroStart(RETRO_YEAR))
      .order('created_at', { ascending: true })
      .range(page * PAGE, page * PAGE + PAGE - 1)
    if (error) return NextResponse.json({ error: 'Falha ao ler o histórico' }, { status: 500 })
    rows.push(...((data ?? []) as RetroRow[]))
    if (!data || data.length < PAGE) break
  }

  // A primeira imagem da conta pode ser de antes do ano; vídeo e Ampliar não servem de capa.
  const { data: oldest } = await supabase.from('renders')
    .select('created_at, ambient, cost_credits, output_url')
    .eq('user_id', user.id)
    .eq('status', 'completed')
    .not('output_url', 'is', null)
    .order('created_at', { ascending: true })
    .limit(10)
  const first = ((oldest ?? []) as RetroRow[]).find(isShowable) ?? null

  const retro = computeRetrospectiva(rows, first)

  // Assina só as imagens que vão para a tela (bucket privado após o flip; renders do fal
  // passam direto).
  const admin = createAdminClient()
  const [signedFirst] = retro.first ? await signRows(admin, [{ url: retro.first.url }], ['url']) : []
  const signedMosaic = await signRows(admin, retro.mosaic.map(url => ({ url })), ['url'])

  return NextResponse.json(
    {
      ...retro,
      first: retro.first && signedFirst?.url ? { ...retro.first, url: signedFirst.url } : null,
      mosaic: signedMosaic.map(r => r.url).filter((u): u is string => !!u),
    },
    { headers: { 'Cache-Control': 'private, no-store' } },
  )
}
