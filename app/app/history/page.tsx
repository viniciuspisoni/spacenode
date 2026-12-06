import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { redirect } from 'next/navigation'
import {
  applyHistoryScope,
  historyReadClient,
  resolveHistoryScope,
  runScopedQuery,
  scopeAuthorIds,
} from '@/lib/history/scope'
import { DEFAULT_FILTERS, isHistoryTab, type HistoryTab } from '@/lib/history/filters'
import { listRenders, type ListCtx } from '@/lib/history/lists'
import type { HistoryListResponse, RenderItem } from '@/lib/history/list-types'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { HistoryClient } from './HistoryClient'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default async function HistoryPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; item?: string }>
}) {
  const sp = await searchParams
  const initialTab: HistoryTab = isHistoryTab(sp.tab) ? sp.tab : 'renders'
  // ?item=<id do render>: o clique num aviso (Web Push) abre o detalhe direto.
  // A permissão é a do próprio detalhe (/api/history/detail).
  const initialItem = typeof sp.item === 'string' && UUID_RE.test(sp.item) ? sp.item : null

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const admin = createAdminClient()

  // ── Escopo ───────────────────────────────────────────────────────────────────
  // Pessoal por padrão; escritório inteiro quando quem abre é owner/admin de um
  // workspace 'office'. O escopo escolhe também o client de leitura: em
  // escritório a RLS por user_id não deixa passar a linha do colega, então a
  // leitura vai de service-role com o filtro de escopo no lugar da RLS.
  // Ver lib/history/scope.ts. O 'office' aqui é o PEDIDO desta tela — as outras
  // superfícies que usam as listagens antigas (plugin SketchUp, modais de
  // importação) não pedem, e seguem pessoais.
  const scope  = await resolveHistoryScope(admin, user.id, 'office')
  const session = supabase as unknown as SupabaseClient
  const readSb = historyReadClient(scope, session, admin)
  const ctx: ListCtx = { scope, readSb, session, admin, userId: user.id }

  const [balance, firstPage, { data: folders }] = await Promise.all([
    // Saldo da bolsa (dono do workspace) — é dele que a geração debita.
    getPayerBalance(admin, user.id),
    // Primeira página pela MESMA função que serve o resto (/api/history/list):
    // projeção explícita, URLs assinadas, total do recorte. Falha aqui não
    // derruba a tela — o client tenta de novo e mostra o aviso.
    listRenders(ctx, DEFAULT_FILTERS, { withTotal: true }).catch((err: unknown): HistoryListResponse<RenderItem> | null => {
      console.error('[history/page]', String((err as Error)?.message ?? err).slice(0, 300))
      return null
    }),
    // parent_id: null = pasta de topo (cliente), preenchido = subpasta (projeto).
    // Pastas seguem PESSOAIS mesmo no histórico de escritório: são organização
    // de quem abre a tela, e ninguém arquiva na pasta do outro.
    supabase.from('render_folders').select('id, name, parent_id, created_at').eq('user_id', user.id).order('created_at', { ascending: false }),
  ])

  // ── Contagens dos chips de pasta ─────────────────────────────────────────────
  // count exato no servidor (head: true — zero linha no payload), no MESMO
  // escopo da grade. Uma linha por render só pra contar empacava no teto de
  // linhas do PostgREST (1.000) — ver o histórico deste arquivo.
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const countScoped = (narrow?: (q: any) => any) =>
    runScopedQuery(scope, s => {
      const q = applyHistoryScope(
        readSb.from('renders').select('id', { count: 'exact', head: true }), s,
        { excludeInternalTest: true },  // mesmo recorte da grade, ou a conta não bate
      )
      return (narrow ? narrow(q) : q) as PromiseLike<{ count: number | null; error: { code?: string } | null }>
    })
  /* eslint-enable @typescript-eslint/no-explicit-any */

  const [unfiledRes, ...folderCountRes] = await Promise.all([
    countScoped(q => q.is('folder_id', null)),
    ...(folders ?? []).map(f => countScoped(q => q.eq('folder_id', f.id))),
  ])

  const counts: Record<string, number> = {}
  ;(folders ?? []).forEach((f, i) => { counts[f.id] = folderCountRes[i]?.count ?? 0 })
  const unfiled = unfiledRes.count ?? 0
  const total   = firstPage?.total ?? (await countScoped()).count ?? 0

  // ── Autoria ──────────────────────────────────────────────────────────────────
  // Mapa user_id → perfil para o selo de autoria e o filtro "Autor". Em escopo
  // de escritório cobre TODOS os membros ativos, não só os autores da primeira
  // página. Admin client: a RLS de profiles não deixa ler o perfil do colega.
  const authorIds = Array.from(new Set([
    ...(await scopeAuthorIds(admin, scope)),
    ...(firstPage?.items ?? []).map(r => r.user_id).filter((v): v is string => !!v),
  ]))
  const { data: authorRows } = await admin
    .from('profiles')
    .select('id, full_name, email')
    .in('id', authorIds)

  const authors: Record<string, { name: string | null; email: string | null }> = {}
  for (const a of authorRows ?? []) {
    authors[a.id] = { name: a.full_name ?? null, email: a.email ?? null }
  }

  return (
    <HistoryClient
      initialTab={initialTab}
      initialPage={firstPage}
      folderCounts={{ counts, unfiled, total }}
      credits={balance.planBalance}
      folders={folders ?? []}
      authors={authors}
      currentUserId={user.id}
      teamView={scope.kind === 'workspace'}
      initialItem={initialItem}
    />
  )
}
