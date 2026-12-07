import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { redirect } from 'next/navigation'
import { canUseOrion } from '@/lib/orion/access'
import { canUseRender3 } from '@/lib/render3/access'
import { orionProvider, orionProviderReady } from '@/lib/orion/provider'
import { ensureProfileRow } from '@/lib/profiles/ensure-profile'
import GenerateClient from './GenerateClient'
import { loadOwnSavedRenderReview } from '@/lib/ai/fidelity/saved-render-review'
import { getFirstImageAccess } from '@/lib/nodi/first-image/access'
import { renderOnboardingSource } from '@/lib/onboarding'

export default async function GeneratePage({
  searchParams,
}: {
  searchParams: Promise<{ source?: string; return?: string; reuse?: string; classico?: string; onboarding?: string }>
}) {
  const sp = await searchParams
  // ?return=spaces/new — veio do fluxo "Novo projeto" sem renders; ao concluir
  // a render, o CTA de resultado volta pro fluxo com ela pré-selecionada.
  const returnTo = sp.return === 'spaces/new' ? ('spaces/new' as const) : undefined
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const admin = createAdminClient()

  // Renderizar 3.0 é a porta de entrada para quem tem acesso a ele: o menu
  // cai aqui sem parâmetros e segue para a tela nova. Com qualquer parâmetro
  // (?classico=1 do link da tela 3.0, ?reuse, ?source, ?return) fica no
  // Renderizar clássico, para não quebrar os fluxos que já apontam para cá.
  const render3Allowed = await canUseRender3(admin, { id: user.id, email: user.email })
  if (Object.keys(sp).length === 0 && render3Allowed) {
    redirect('/app/renderizar-3')
  }
  // Links antigos do "Como usar" (?onboarding=model|photo, só ele) seguem para
  // o guia da primeira imagem do 3.0, que agora é o destino desses caminhos.
  const onboarding = renderOnboardingSource(sp.onboarding)
  if (onboarding && Object.keys(sp).length === 1 && render3Allowed) {
    redirect(`/app/renderizar-3?onboarding=${onboarding}`)
  }

  // Tentativas com erro não removem o guia da primeira imagem concluída.
  // O .then() já dispara a requisição, correndo em paralelo com o bloco abaixo.
  const renderCountPromise = supabase
    .from('renders')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .eq('status', 'completed')
    .then(({ count }) => count ?? 0)
  const reviewPromise = loadOwnSavedRenderReview(supabase, user.id, sp.reuse)
  const pilotPromise = getFirstImageAccess(admin, user)

  // Materiais/config são do PRÓPRIO usuário; o saldo exibido/gateado é da
  // bolsa (dono do workspace) — é dele que a geração debita.
  let [{ data: profile }, balance] = await Promise.all([
    supabase
      .from('profiles')
      .select('project_materials, project_config')
      .eq('id', user.id)
      .single(),
    getPayerBalance(admin, user.id),
  ])

  // Usuário pré-existente (antes do trigger handle_new_user) — cria profile
  // agora, sem nunca sobrescrever um que já exista (ver ensureProfileRow).
  if (!profile) {
    await ensureProfileRow(admin, user)
    profile = { project_materials: null, project_config: null }
    balance = await getPayerBalance(admin, user.id)
  }

  const [renderCount, review, firstImageAccess] = await Promise.all([renderCountPromise, reviewPromise, pilotPromise])

  // Orion: mesmo gate da API (ORION_INTERNAL_ENABLED + usuário autenticado).
  // Checado AQUI, no servidor — o client só recebe um booleano já decidido, e
  // a rota /api/generate re-valida em toda geração. Sem credencial do
  // fornecedor ativo o card nem aparece: ofereceria uma geração que falharia.
  const orionAllowed =
    (await canUseOrion({ id: user.id, email: user.email })) && orionProviderReady()

  return (
    <GenerateClient
      userId={user.id}
      firstImagePilotEnabled={firstImageAccess.enabled}
      firstImageInternalTools={firstImageAccess.internalTools}
      key={`${user.id}:${review?.id ?? sp.source ?? 'new'}`}
      orionEnabled={orionAllowed}
      render3Enabled={render3Allowed}
      orionProvider={orionAllowed ? orionProvider() : undefined}
      // Saldo TOTAL da bolsa (mensais + extras) — é o que consume_workspace_nodes
      // debita, então é o que gateia o CTA e alimenta o contador de renders.
      initialCredits={balance.totalBalance}
      initialMaterials={review?.materials ?? profile.project_materials ?? undefined}
      initialConfig={review?.config ?? profile.project_config ?? undefined}
      initialSourceUrl={review?.inputUrl ?? sp.source}
      initialReview={review ?? undefined}
      returnTo={returnTo}
      firstRender={renderCount === 0}
      showPlanOffer={balance.planId === 'free' && !balance.pooled}
    />
  )
}
