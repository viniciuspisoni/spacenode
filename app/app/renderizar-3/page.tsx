import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { canUseRender3 } from '@/lib/render3/access'
import { RENDER3_DEFAULT_ENGINE, RENDER3_ENGINES, RENDER3_ENGINE_ORDER } from '@/lib/render3/config'
import { getTeamContext, listStyles } from '@/lib/equipe/server'
import type { TeamStyle } from '@/lib/equipe/styles'
import Render3Client, { type Render3EngineView } from './Render3Client'

// Renderizar 3.0 — aberto a todo usuário logado quando RENDER3_ENABLED=1
// (lib/render3/access). Com a chave desligada a página não existe.
//
// Equipe 3.0: no Pro em diante (plano do dono do escritório) o painel ganha a
// linha "Estilo da equipe". ?estilo=<id> (vindo da tela Equipe) escolhe o
// estilo; sem ele, entra o estilo padrão do escritório, se houver.
export default async function Renderizar3Page({
  searchParams,
}: {
  searchParams: Promise<{ estilo?: string }>
}) {
  const { estilo } = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const admin = createAdminClient()
  if (!(await canUseRender3(admin, { id: user.id, email: user.email }))) notFound()

  const [balance, teamStyles] = await Promise.all([
    getPayerBalance(admin, user.id),
    loadTeamStyles(admin, user.id),
  ])
  // Só o que a UI precisa — endpoint e custo em US$ ficam no servidor.
  const engines: Render3EngineView[] = RENDER3_ENGINE_ORDER.map(id => {
    const e = RENDER3_ENGINES[id]
    return { id, name: e.name, nodes: e.nodes, options: e.variants.length }
  })
  const initialStyle = teamStyles.find(s => s.id === estilo) ?? teamStyles.find(s => s.isDefault) ?? null

  return (
    <Render3Client
      initialCredits={balance.totalBalance}
      engines={engines}
      defaultEngine={RENDER3_DEFAULT_ENGINE}
      teamStyles={teamStyles}
      initialStyleId={initialStyle?.id ?? null}
    />
  )
}

async function loadTeamStyles(admin: ReturnType<typeof createAdminClient>, userId: string): Promise<TeamStyle[]> {
  const ctx = await getTeamContext(admin, userId)
  if (!ctx?.teamEnabled) return []
  return (await listStyles(admin, ctx.ws.workspaceId)).styles
}
