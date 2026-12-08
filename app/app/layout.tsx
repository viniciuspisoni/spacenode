import { Suspense } from 'react'
import localFont from 'next/font/local'
import { Ambient } from '@/components/app/glass'
import { signRows } from '@/lib/storage/signed'
import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import Sidebar from '@/components/app/Sidebar'
import WelcomeTour from '@/components/app/WelcomeTour'
import AttributionBinder from '@/components/marketing/AttributionBinder'
import NodiRoot from '@/components/nodi/NodiRoot'
import { isNodiEnabled } from '@/lib/nodi/flags'
import { render3FlagOn } from '@/lib/render3/access'
import SignupConversionPing from '@/components/SignupConversionPing'
import { getPlanById, type PlanId } from '@/lib/plans'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerBalance } from '@/lib/workspaces/balance'
import { canSeeBetaFeedback } from '@/lib/beta-feedback/access'
import CompleteContact from '@/components/app/CompleteContact'
import { contactCaptureEnabled, readOwnContact } from '@/lib/customer-contact/server'
import { needsContactCapture } from '@/lib/customer-contact/validation'

// Geist Mono só no /app: títulos das seções da sidebar e rótulos do saldo.
// Mesmo arquivo que o Next traz no devtools (de onde também veio a Geist), só o
// subconjunto latino (cobre o português inteiro), pesos 400–600.
const geistMono = localFont({
  src: '../../public/fonts/geist-mono-latin.woff2',
  weight: '400 600',
  style: 'normal',
  variable: '--font-geist-mono',
  display: 'swap',
})

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  if (contactCaptureEnabled()) {
    const { contact, unavailable } = await readOwnContact(supabase, user.id)
    if (unavailable || needsContactCapture(contact)) return <CompleteContact unavailable={unavailable} />
  }

  const userName   = user.user_metadata.full_name ?? user.email ?? 'usuário'
  const userAvatar = user.user_metadata.avatar_url ?? null

  // Saldo + plano da "bolsa": dono do workspace ativo (individual = ele mesmo).
  // Lê via service-role porque o membro não enxerga o saldo do dono pelo RLS.
  // Em paralelo, o flag do tour de boas-vindas (NULL = nunca visto → abre sozinho).
  // O terceiro é o papel de parede: o último render do usuário, borrado, é o
  // que o vidro refrata (mesmo recurso do painel v1 do plugin). Uma linha só,
  // e a falha não é erro visível — sem ele fica o degradê neutro do CSS.
  // O último diz se a ficha do grupo beta aparece na sidebar (falha = não aparece).
  const [balance, onboardingRow, lastRenderRow, betaFeedback] = await Promise.all([
    getPayerBalance(createAdminClient(), user.id),
    supabase
      .from('profiles')
      .select('onboarding_completed_at')
      .eq('id', user.id)
      .maybeSingle(),
    supabase
      .from('renders')
      .select('output_url')
      .eq('user_id', user.id)
      .eq('status', 'completed')
      .not('output_url', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    canSeeBetaFeedback(createAdminClient(), user),
  ])

  const [signedLastRender] = await signRows(
    createAdminClient(),
    lastRenderRow.data ? [lastRenderRow.data] : [],
    ['output_url'],
  )

  // Sem linha de perfil não há onde persistir a conclusão — não abre o tour
  // (senão ele voltaria a cada visita).
  const needsOnboarding =
    !!onboardingRow.data && onboardingRow.data.onboarding_completed_at === null

  const planId       = (balance.planId as PlanId) ?? 'free'
  const plan         = getPlanById(planId)
  const planTotal    = plan?.nodes ?? 0
  const planBalance  = balance.planBalance
  const extraBalance = balance.extraBalance

  return (
    // .spn-app: o escopo do vidro. Baixa a intensidade do papel de parede e
    // levanta o texto terciário — no plugin todo texto fica sobre vidro, aqui
    // títulos e microcópia caem direto no papel (ver globals.css, "Escopo do
    // app"). O fundo chapado sai daqui e do <main>: é o <Ambient/> que pinta.
    <div className={`spn-app ${geistMono.variable}`} style={{ display: 'flex', height: '100vh', overflow: 'hidden' }}>
      <Ambient fallbackUrl={signedLastRender?.output_url ?? null} />
      <Sidebar
        userName={userName}
        userAvatar={userAvatar}
        planBalance={planBalance}
        planTotal={planTotal}
        extraBalance={extraBalance}
        planId={planId}
        betaFeedback={betaFeedback}
      />
      {/* z-index 1: acima do papel de parede, que é fixed em z-index 0. */}
      <main style={{ flex: 1, overflow: 'hidden', minHeight: 0, display: 'flex', position: 'relative', zIndex: 1 }}>
        {children}
      </main>
      <WelcomeTour needsOnboarding={needsOnboarding} nodiEnabled={isNodiEnabled()} render3Enabled={render3FlagOn()} />
      {/* Vincula a atribuição de campanha (cookie first-party) ao cadastro —
          uma única vez por CONTA (o flag por navegador engolia o cadastro de
          quem criava a segunda conta na mesma máquina), best-effort. */}
      <AttributionBinder userId={user.id} />
      <Suspense fallback={null}>
        <SignupConversionPing />
      </Suspense>
      {/* Nodi (assistente) — ativação gradual via NODI_ENABLED, lido no servidor */}
      {isNodiEnabled() && <NodiRoot />}
    </div>
  )
}
