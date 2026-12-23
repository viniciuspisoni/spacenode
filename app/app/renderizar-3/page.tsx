import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { canUseRender3, quasar35FlagOn } from '@/lib/render3/access'
import { canUseUpscale3 } from '@/lib/upscale3/access'
import { UPSCALE3_NODES } from '@/lib/upscale3/config'
import { RENDER3_DEFAULT_ENGINE, RENDER3_ENGINES, render3EngineOrder } from '@/lib/render3/config'
import { getTeamContext, listStyles } from '@/lib/equipe/server'
import type { TeamStyle } from '@/lib/equipe/styles'
import { renderOnboardingSource } from '@/lib/onboarding'
import { isNodiEnabled } from '@/lib/nodi/flags'
import Render3Client, { type Render3EngineView } from './Render3Client'

// Renderizar 3.0 — aberto a todo usuário logado quando RENDER3_ENABLED=1
// (lib/render3/access). Com a chave desligada a página não existe.
//
// Equipe 3.0: no Pro em diante (plano do dono do escritório) o painel ganha a
// linha "Estilo da equipe". ?estilo=<id> (vindo da tela Equipe) escolhe o
// estilo; sem ele, entra o estilo padrão do escritório, se houver.
//
// Guia da primeira imagem: ?onboarding=model|photo (caminhos do "Como usar")
// abre o guia; sem o parâmetro, ele abre sozinho para a conta sem render
// concluído (mesma contagem do Renderizar clássico).
//
// Resultado dos motores que só geram em 2K (Rigel e Sirius 3.0): botões
// "Ampliar 4K" e "Ampliar 8K", pelo Ampliar 3.0, sem sair da tela.
export default async function Renderizar3Page({
  searchParams,
}: {
  searchParams: Promise<{ estilo?: string; onboarding?: string }>
}) {
  const { estilo, onboarding } = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const admin = createAdminClient()
  if (!(await canUseRender3(admin, { id: user.id, email: user.email }))) notFound()

  const [balance, teamStyles, renderCount] = await Promise.all([
    getPayerBalance(admin, user.id),
    loadTeamStyles(admin, user.id),
    supabase.from('renders').select('*', { count: 'exact', head: true })
      .eq('user_id', user.id).eq('status', 'completed')
      .then(({ count }) => count ?? 0),
  ])
  // Só o que a UI precisa — endpoint e custo em US$ ficam no servidor.
  const engines: Render3EngineView[] = render3EngineOrder(quasar35FlagOn()).map(id => {
    const e = RENDER3_ENGINES[id]
    return { id, name: e.name, nodes: e.nodes, options: e.variants.length, uhdNodes: e.uhd?.nodes ?? null }
  })
  const initialStyle = teamStyles.find(s => s.id === estilo) ?? teamStyles.find(s => s.isDefault) ?? null
  // Ampliar 4K / 8K no resultado dos motores só 2K: pelo Ampliar 3.0, então
  // segue a chave dele (UPSCALE3_ENABLED). Desligada, o botão não aparece.
  const upscale = (await canUseUpscale3(admin, { id: user.id, email: user.email })) ? { nodes: UPSCALE3_NODES } : null

  return (
    <Render3Client
      initialCredits={balance.totalBalance}
      upscale={upscale}
      engines={engines}
      defaultEngine={RENDER3_DEFAULT_ENGINE}
      teamStyles={teamStyles}
      initialStyleId={initialStyle?.id ?? null}
      guide={{
        userId: user.id,
        source: renderOnboardingSource(onboarding),
        firstRender: renderCount === 0,
        nodi: isNodiEnabled(),
      }}
    />
  )
}

async function loadTeamStyles(admin: ReturnType<typeof createAdminClient>, userId: string): Promise<TeamStyle[]> {
  const ctx = await getTeamContext(admin, userId)
  if (!ctx?.teamEnabled) return []
  return (await listStyles(admin, ctx.ws.workspaceId)).styles
}
