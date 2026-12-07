import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { signRows } from '@/lib/storage/signed'
import { getPlanById, type PlanId } from '@/lib/plans'
import { getPlanDisplayName } from '@/lib/plan-display'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { getEnabledModules } from '@/lib/nav/modules-config'
import { canUseRender3 } from '@/lib/render3/access'
import { RENDER3_DEFAULT_ENGINE, RENDER3_ENGINES } from '@/lib/render3/config'
import { RETRO_MIN_RENDERS, isRetroLive, retroStart } from '@/lib/retrospectiva'
import { REFERRAL_BAND_COOKIE, referralUrl, showReferralBand } from '@/lib/referrals/view'
import { readEmailPreference } from '@/lib/email/preferences'
import Dashboard, { type DashboardTool } from './_components/Dashboard'
import type { RecentRender } from './_components/RecentCard'

const monthStart = () => {
  const d = new Date()
  return new Date(d.getFullYear(), d.getMonth(), 1).toISOString()
}

const RECENT_LIMIT = 8

const TOOL_DESC: Record<string, string> = {
  renderizar:        'Do print ao render fotorrealista, preso à sua câmera.',
  spaces:            'Novas vistas que preservam o DNA da Vista Mestre do projeto.',
  editar:            'Ajuste áreas específicas sem perder a geometria.',
  ampliar:           'Mais resolução e detalhe para imprimir grande.',
  animar:            'Vídeos de apresentação a partir de uma imagem.',
  finalizar:         'Camadas, ajustes finais e exportação.',
  planta_humanizada: 'Plantas humanizadas com materiais reais.',
  blocos_3d:         'Modelos 3D a partir de uma imagem.',
  isometricas:       'Vistas isométricas do projeto.',
  prancha_ia:        'Carrosséis e pranchas montados automaticamente.',
  moodboard:         'Atmosfera, paleta e referências em um só lugar.',
}

// Mesma fonte que a sidebar (lib/nav/modules-config): desativar um módulo lá some
// com ele daqui também.
const TOOLS: DashboardTool[] = getEnabledModules('criar').map(m => ({
  id: m.id,
  href: m.href,
  label: m.label,
  desc: TOOL_DESC[m.id] ?? '',
  beta: m.beta,
}))

export default async function AppPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const firstName = (user.user_metadata.full_name ?? user.email ?? 'usuário').split(' ')[0]

  const admin = createAdminClient()
  const retroLive = isRetroLive()
  const [payerBalance, recentResult, countResult, monthResult, render3, retroCount, onboardingRow, signupsResult, cookieStore, emailPref] = await Promise.all([
    // Saldo/plano da bolsa (dono do workspace) — é dele que a geração debita.
    getPayerBalance(admin, user.id),
    supabase.from('renders')
      .select('id, output_url, input_url, ambient, style, lighting, model, cost_credits, status, created_at')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(RECENT_LIMIT),
    supabase.from('renders')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', user.id),
    supabase.from('renders')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .gte('created_at', monthStart()),
    canUseRender3(admin, user),
    // Retrospectiva: imagens concluídas no ano. Só a contagem; os números completos
    // saem de /api/users/me/retrospectiva quando os cartões abrem.
    retroLive
      ? supabase.from('renders')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .eq('status', 'completed')
        .gte('created_at', retroStart())
      : Promise.resolve({ count: 0 }),
    // Mesmo flag do layout: com o tour de boas-vindas para abrir, a retrospectiva espera.
    supabase.from('profiles')
      .select('onboarding_completed_at')
      .eq('id', user.id)
      .maybeSingle(),
    // Parcerias: quantas contas o link desta pessoa já trouxe (a faixa muda o título).
    admin.from('referrals')
      .select('*', { count: 'exact', head: true })
      .eq('referrer_user_id', user.id),
    cookies(),
    // Novidades por e-mail: sem escolha registrada, o Dashboard pergunta uma vez.
    readEmailPreference(supabase, user.id),
  ])

  const planId = (payerBalance.planId as PlanId) ?? 'free'
  const engine = RENDER3_ENGINES[RENDER3_DEFAULT_ENGINE]
  // A retrospectiva é a porta de entrada da nova versão: só para quem já tem o 3.0.
  const retroEligible = retroLive && render3 && (retroCount.count ?? 0) >= RETRO_MIN_RENDERS
  const needsOnboarding = !!onboardingRow.data && onboardingRow.data.onboarding_completed_at === null
  const referral = showReferralBand({
    hasResult: (recentResult.data ?? []).some(r => r.status === 'completed'),
    ownAccount: payerBalance.payerId === user.id,
    snoozed: cookieStore.has(REFERRAL_BAND_COOKIE),
  })
    ? { url: referralUrl(process.env.NEXT_PUBLIC_APP_URL, user.id), signups: signupsResult.count ?? 0 }
    : null
  // Tabela ausente (antes da migration) = indisponível: não pergunta.
  const emailAsk = !emailPref.unavailable && !emailPref.pref && user.email ? { email: user.email } : null

  return (
    <Dashboard
      userId={user.id}
      firstName={firstName}
      planName={getPlanDisplayName(planId)}
      planTotal={getPlanById(planId)?.nodes ?? 0}
      planBalance={payerBalance.planBalance}
      extraBalance={payerBalance.extraBalance}
      totalRenders={countResult.count ?? 0}
      monthRenders={monthResult.count ?? 0}
      // Assina URLs de Storage antes de passar pro client (bucket privado após o
      // flip). Renders são FAL hoje → no-op, mas embrulhamos igual.
      renders={(await signRows(admin, recentResult.data ?? [], ['output_url', 'input_url'])) as RecentRender[]}
      tools={TOOLS}
      render3={render3 ? { nodes: engine.nodes } : null}
      retro={retroEligible ? { autoOpen: !needsOnboarding } : null}
      referral={referral}
      emailAsk={emailAsk}
    />
  )
}
