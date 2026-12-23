// /app/equipe — Equipe 3.0. Só busca dados; a apresentação está em
// _components/EquipeView (Pro em diante) e _components/EquipeUpsell (abaixo).
//
// Regras de acesso (as mesmas desde a Fase 2, junho/26):
//   • o módulo existe a partir do Pro, pelo plano do DONO do workspace;
//   • dono e admin veem o escritório inteiro (mural, pessoas, consumo);
//   • membro vê só o próprio trabalho, as próprias revisões e os estilos.
// As tabelas novas não têm RLS de leitura: tudo passa por getTeamContext.

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { canUseRender3, quasar35FlagOn } from '@/lib/render3/access'
import { RENDER3_ENGINES, render3EngineOrder } from '@/lib/render3/config'
import {
  countApprovedSince, fetchTeamFeed, getTeamContext, listMembers, listMyReviews, listPendingReviews,
  listStyles, listUsage,
} from '@/lib/equipe/server'
import { lastMonths, monthBounds, monthKeyBRT, monthLabel, projectDaysLeft, summarizeUsage } from '@/lib/equipe/usage'
import type { PersonView, TeamInvite } from '@/lib/equipe/types'
import { UUID_RE } from '@/lib/history/filters'
import EquipeView from './_components/EquipeView'
import EquipeUpsell from './_components/EquipeUpsell'
import styles from './Equipe.module.css'

export const dynamic = 'force-dynamic'

export default async function EquipePage({
  searchParams,
}: {
  searchParams: Promise<{ pessoa?: string }>
}) {
  const { pessoa } = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const admin = createAdminClient()
  const ctx = await getTeamContext(admin, user.id)
  if (!ctx) {
    return (
      <div className={styles.page}>
        <div className={styles.wrap}>
          <div className={`${styles.section} ${styles.hero}`}>
            <h1 className={styles.title}>Equipe.<span>Não encontramos um escritório para esta conta.</span></h1>
          </div>
        </div>
      </div>
    )
  }
  const { ws, isManager } = ctx
  const wsId = ws.workspaceId

  const now = new Date()
  const months = lastMonths(12, now)
  const thisMonth = monthKeyBRT(now)
  const prevMonth = months[months.length - 2]

  const [members, activityRes] = await Promise.all([
    listMembers(admin, wsId),
    admin.from('workspace_member_usage').select('user_id, last_activity').eq('workspace_id', wsId),
  ])
  const lastActivity = new Map((activityRes.data ?? []).map(a => [a.user_id as string, (a.last_activity as string | null) ?? null]))

  const basePeople = (byUser: Record<string, { images: number; nodes: number }> = {}): PersonView[] =>
    members
      .map(m => ({
        ...m,
        isSelf: m.userId === user.id,
        monthImages: byUser[m.userId]?.images ?? 0,
        monthNodes: byUser[m.userId]?.nodes ?? 0,
        lastActivity: lastActivity.get(m.userId) ?? null,
      }))
      .sort((a, b) => {
        if (a.role === 'owner' && b.role !== 'owner') return -1
        if (b.role === 'owner' && a.role !== 'owner') return 1
        return b.monthNodes - a.monthNodes || a.name.localeCompare(b.name, 'pt-BR')
      })

  // Abaixo do Pro: apresenta o módulo (e as pessoas, se a equipe já existia).
  if (!ctx.teamEnabled) {
    return <EquipeUpsell workspaceName={ws.name} people={basePeople()} isManager={isManager} />
  }

  const initialPerson = isManager && pessoa && UUID_RE.test(pessoa) && members.some(m => m.userId === pessoa) ? pessoa : null

  const [balance, usage, invitesRes, pending, mine, feed, stylesRes, approved, render3] = await Promise.all([
    getPayerBalance(admin, user.id),
    listUsage(admin, wsId, months),
    isManager
      ? admin.from('workspace_invites').select('id, email, role, expires_at')
          .eq('workspace_id', wsId).eq('status', 'pending').order('created_at', { ascending: false })
      : Promise.resolve({ data: [] }),
    isManager ? listPendingReviews(admin, wsId) : Promise.resolve([]),
    listMyReviews(admin, wsId, user.id),
    isManager ? fetchTeamFeed(admin, wsId, { userId: initialPerson, limit: 24 }) : Promise.resolve(null),
    listStyles(admin, wsId),
    isManager ? countApprovedSince(admin, wsId, monthBounds(thisMonth).from) : Promise.resolve(0),
    canUseRender3(admin, { id: user.id, email: user.email }),
  ])

  const monthly = usage.available ? summarizeUsage(usage.rows, months) : null
  const current = monthly?.[monthly.length - 1]
  const prev = monthly?.find(m => m.month === prevMonth)
  const people = basePeople(current?.byUser)
  const self = people.find(p => p.isSelf)

  const invites: TeamInvite[] = ((invitesRes.data ?? []) as Record<string, unknown>[]).map(i => ({
    id: String(i.id), email: String(i.email), role: String(i.role), expiresAt: String(i.expires_at),
  }))

  return (
    <EquipeView
      workspaceName={ws.name}
      isManager={isManager}
      selfId={user.id}
      seatLimit={ctx.seatLimit}
      quotasEnabled={ctx.quotasEnabled}
      // Membro recebe só a própria linha com números; dos colegas, nome e papel.
      people={isManager ? people : people.map(p => (p.isSelf ? p : { ...p, email: '', monthImages: 0, monthNodes: 0, lastActivity: null, cap: null }))}
      invites={invites}
      balance={balance.totalBalance}
      daysLeft={monthly ? projectDaysLeft(balance.totalBalance, prev?.nodes ?? 0, current?.nodes ?? 0, now) : null}
      monthLabel={monthLabel(thisMonth).split(' de ')[0]}
      month={isManager
        ? { images: current?.images ?? 0, nodes: current?.nodes ?? 0 }
        : { images: self?.monthImages ?? 0, nodes: self?.monthNodes ?? 0 }}
      approvedThisMonth={approved}
      pending={pending}
      mine={mine}
      feed={feed}
      initialPerson={initialPerson}
      // Consumo do escritório inteiro só vai para o gestor.
      usage={isManager ? monthly : null}
      styles={stylesRes.available ? stylesRes.styles : null}
      engines={render3EngineOrder(quasar35FlagOn()).map(id => ({ id, name: RENDER3_ENGINES[id].name, nodes: RENDER3_ENGINES[id].nodes }))}
      render3Href={render3 ? '/app/renderizar-3' : null}
      now={now}
    />
  )
}
