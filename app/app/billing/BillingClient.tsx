'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ANNUAL_BILLING_ENABLED, ANNUAL_DISCOUNT_PERCENT, SELLABLE_PLANS, getPlanById, type PaidPlanId, type PlanId, type BillingCycle } from '@/lib/plans'
import { clearIntentCookie } from '@/lib/analytics/attribution'
import { track } from '@/lib/analytics/client'
import { POST_RESULT_VERSION } from '@/lib/onboarding/post-result'
import { getPlanDisplayName } from '@/lib/plan-display'
import { supportWhatsAppUrl } from '@/lib/support'
import { EXTRA_NODE_PACKS, type ExtraPackSize } from '@/lib/extra-nodes'
import { ASAAS_CHECKOUT_ENABLED } from '@/lib/asaas/flags'
import { RowIcon, Segmented, SettingGroup, SettingRow, Sheet, summarize } from '@/components/app/glass'
import {
  EXTRA_NODES_VALIDITY_COPY,
  EXTRA_NODES_VALIDITY_MONTHS,
  EXTRA_NODES_VALIDITY_SHORT,
  NODES_GRACE_COPY,
  NODES_LEGACY_GRACE_PERSONAL_COPY,
  NODES_POLICY_COPY,
  NODES_ROLLOVER_COPY,
  graceDaysLeft,
  isLegacyNodesRule,
} from '@/lib/billing/nodes'
import {
  isLaunchOfferOpen,
  launchOfferPrice,
  launchOfferDeadlineLabel,
  formatBRL,
  LAUNCH_OFFER_HEADLINE,
  LAUNCH_OFFER_PITCH,
} from '@/lib/launch-offer'

/** Desfecho do checkout recém-concluído. Ver readCheckoutNotice em page.tsx. */
export interface CheckoutNotice {
  kind:    'ok' | 'pending'
  message: string
}

/** Checkout a retomar logo que a página abre — a intenção capturada no CTA
 *  "Começar com <plano>" da landing, validada em page.tsx. */
export interface ResumeCheckout {
  plan:    PaidPlanId
  billing: BillingCycle
}

export interface ExtraPackRow {
  id:              string
  pack_size:       number
  nodes_initial:   number
  nodes_remaining: number
  purchased_at:    string
  /** 'infinity' (sem validade) nos comprados antes da vigência da regra de
   *  dezembro/2026; data (12 meses depois da compra) nos comprados depois. */
  expires_at:      string
  status:          string
  source_type:     'purchase' | 'referral'
}

export interface CurrentContract {
  amount: number
  billing: BillingCycle
  grandfathered: boolean
  /** Quem cobra. Anual do Asaas não tem portal: mostra até quando vale. */
  provider?: 'stripe' | 'asaas'
  /** Fim do contrato anual do Asaas (ISO). */
  endsAt?: string
  installments?: number
  /** Início da assinatura (ISO): start_date do Stripe ou starts_at do Asaas.
   *  Antes da vigência da regra de dezembro/2026, ela mantém os 90 dias. */
  startedAt?: string
}

interface BillingClientProps {
  currentContract?: CurrentContract | null
  plan:    string
  balance: { plan: number; extra: number; total: number }
  /**
   * Fim da janela de validade pós-cancelamento (ISO), quando os Nodes mensais
   * acumulados expiram. null = assinatura ativa, saldo sem prazo.
   */
  nodesExpireAt?: string | null
  extras:  ExtraPackRow[]
  /** true = saldo exibido é a bolsa do workspace (membro de escritório). */
  pooled?: boolean
  /** true = nunca assinou, então cai na oferta de lançamento (50% no 1º mês). */
  offerEligible?: boolean
  /** Resultado do checkout que trouxe o usuário de volta pra cá, se houve. */
  notice?: CheckoutNotice | null
  /** Volta voluntária de um checkout de assinatura sem concluir. */
  canceled?: boolean
  /** Abre o checkout deste plano sozinho, uma vez, ao montar. */
  resume?: ResumeCheckout | null
  /** A visible selection from a useful result; does not initiate checkout. */
  postResultPlan?: 'essence' | null
}

type CheckoutPayload =
  | { type: 'plan';  id: PaidPlanId; billing: BillingCycle; resume?: boolean }
  | { type: 'extra'; id: ExtraPackSize }

/** O anual aparece quando o Stripe o vende ou quando o Asaas está ligado. */
const ANNUAL_ON_SALE = ANNUAL_BILLING_ENABLED || ASAAS_CHECKOUT_ENABLED

/** Com o Asaas ligado, anual e nodes extras saem por ele (Pix ou cartão,
 *  anual em até 12x). O mensal continua no Stripe. */
function checkoutEndpoint(payload: CheckoutPayload): string {
  if (!ASAAS_CHECKOUT_ENABLED) return '/api/stripe/checkout'
  if (payload.type === 'extra') return '/api/asaas/checkout'
  return payload.billing === 'annual' ? '/api/asaas/checkout' : '/api/stripe/checkout'
}

async function startCheckout(payload: CheckoutPayload): Promise<{ url?: string; error?: string }> {
  const res = await fetch(checkoutEndpoint(payload), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (res.status === 401) {
    // Sessão caiu: volta para cá depois do login, com a query que houver.
    const back = window.location.pathname + window.location.search
    window.location.href = `/login?next=${encodeURIComponent(back)}`
    return {}
  }
  return await res.json() as { url?: string; error?: string }
}

/** Packs comprados antes da vigência da regra de dezembro/2026 vêm com
 *  expires_at = 'infinity' (sem validade); os comprados depois, com data. */
function hasExpiry(date: string): boolean {
  return Number.isFinite(new Date(date).getTime())
}

function daysUntil(date: string): number {
  const ms = new Date(date).getTime() - Date.now()
  return Math.max(0, Math.ceil(ms / (1000 * 60 * 60 * 24)))
}

/** O pack com data que vence primeiro — é ele que o consumo debita antes. */
function nextExpiry(extras: ExtraPackRow[]): string | null {
  const dated = extras.map(p => p.expires_at).filter(hasExpiry)
  if (dated.length === 0) return null
  return dated.reduce((a, b) => (new Date(a).getTime() <= new Date(b).getTime() ? a : b))
}

function formatDay(date: string): string {
  return new Date(date).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
}

export function BillingClient({ plan, balance, nodesExpireAt, extras, pooled, offerEligible, notice, canceled, resume, postResultPlan, currentContract }: BillingClientProps) {
  const router = useRouter()
  const highlightedPlan = plan === 'free' && !pooled ? postResultPlan : null
  useEffect(() => { track('plans_viewed', { surface: 'app_billing', ...(highlightedPlan ? { plan: highlightedPlan, from: 'render_result', flow_version: POST_RESULT_VERSION } : {}) }) }, [highlightedPlan])
  // Extras para qualquer plano pago (Starter incluso desde 2026-08-31).
  const isExtraBlocked = plan === 'free'
  // Assinante de um plano aposentado (Office desde 2026-08-31, Starter desde
  // 2026-09-12): a vitrine não o exibe, mas os benefícios seguem até troca ou
  // cancelamento — rotulado como plano legado. Quem sai de um desses planos
  // não pode recontratá-lo (isSellablePlanId barra no checkout).
  const legacyPlan   = getPlanById(plan as PlanId)
  const isLegacyPlan = Boolean(legacyPlan?.legacy)
  // Starter pede o rótulo "Legacy" (em inglês, por decisão de produto);
  // os demais legados usam o rótulo genérico em português.
  const legacyBadge  = plan === 'starter' ? 'Legacy' : 'plano legado'
  const [billing, setBilling] = useState<BillingCycle>('monthly')
  const [loading, setLoading] = useState<string | null>(null)
  const [error,   setError]   = useState<string | null>(null)
  // Os packs já comprados são consulta, não decisão: viram uma linha que
  // mostra o total e abrem a folha com o extrato de cada um.
  const [extractOpen, setExtractOpen] = useState(false)

  const handlePlan = async (id: PaidPlanId, cycle: BillingCycle = billing, resumed = false) => {
    setLoading(`plan-${id}`); setError(null)
    const r = await startCheckout({ type: 'plan', id, billing: cycle, resume: resumed || undefined })
    if (r.error) { setError(r.error); setLoading(null); return }
    if (r.url) window.location.assign(r.url)
  }

  // Retomada pós-cadastro: a pessoa clicou "Começar com <plano>" na landing,
  // criou a conta e caiu aqui com ?plan=…&resume=1. Abre o checkout desse
  // plano sem pedir um segundo clique. Uma vez só (ref), e a URL é limpa
  // ANTES de sair para o Stripe: voltar do checkout não reabre o checkout.
  // O cookie de intenção é consumido aqui — a única leitura que ainda faltava
  // (o binder de atribuição, no layout) já aconteceu neste mesmo carregamento.
  //
  // Segunda trava, por ABA (sessionStorage): o SignupConversionPing, montado
  // no layout, também reescreve a URL no mesmo mount e pode devolver o
  // `resume=1`; e o "voltar" do Stripe recarrega esta página com a URL que
  // estava no histórico. Sem a trava, cada volta reabriria o checkout.
  const resumedRef = useRef(false)
  useEffect(() => {
    if (!resume || resumedRef.current) return
    resumedRef.current = true
    const key = `sn_resume_done:${resume.plan}`
    let alreadyDone = false
    try {
      alreadyDone = window.sessionStorage.getItem(key) === '1'
      if (!alreadyDone) window.sessionStorage.setItem(key, '1')
    } catch {
      // Sem sessionStorage a trava por ref já cobre o mount; segue.
    }
    router.replace('/app/billing', { scroll: false })
    if (alreadyDone) return
    clearIntentCookie()
    setBilling(resume.billing)
    void handlePlan(resume.plan, resume.billing, true)
    // handlePlan muda a cada render (fecha sobre billing); a retomada é um
    // evento de montagem, não uma reação a estado.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resume])
  const handleExtra = async (id: ExtraPackSize) => {
    setLoading(`extra-${id}`); setError(null)
    const r = await startCheckout({ type: 'extra', id })
    if (r.error) { setError(r.error); setLoading(null); return }
    if (r.url) window.location.assign(r.url)
  }
  // Billing Portal do Stripe — trocar cartão, ver faturas, cancelar.
  // Só para o pagador (membro de workspace não tem assinatura própria).
  const handlePortal = async () => {
    setLoading('portal'); setError(null)
    const res = await fetch('/api/stripe/portal', { method: 'POST' })
    if (res.status === 401) { window.location.href = '/login'; return }
    const r = await res.json() as { url?: string; error?: string }
    if (r.error) { setError(r.error); setLoading(null); return }
    if (r.url) window.location.assign(r.url)
  }
  // O anual do Asaas não tem portal (nem renovação automática): a linha do
  // plano mostra até quando ele vale, e mudanças passam pelo suporte.
  const asaasContract = currentContract?.provider === 'asaas' ? currentContract : null
  const canManage = plan !== 'free' && !pooled && !asaasContract
  // Assinante do mensal olhando o anual: o card do plano atual vira opção de
  // compra (a rota do Asaas só abre com a renovação do mensal desligada).
  const canGoAnnual = billing === 'annual' && ASAAS_CHECKOUT_ENABLED && !pooled &&
    currentContract?.provider === 'stripe' && currentContract.billing === 'monthly'
  // Só no mensal: o desconto é da primeira mensalidade.
  const showOffer = Boolean(offerEligible) && billing === 'monthly' && isLaunchOfferOpen()
  // Cancelou e ainda tem saldo acumulado: a contagem regressiva da janela.
  const graceLeft = graceDaysLeft(nodesExpireAt)
  const inGrace   = graceLeft > 0 && balance.plan > 0
  // Assinatura atual iniciada antes da vigência da regra de dezembro/2026:
  // para ela ainda valem os 90 dias depois do fim. Sem data, não afirma nada.
  const legacyNodesRule = Boolean(currentContract?.startedAt) && isLegacyNodesRule(currentContract?.startedAt)
  const extraExpiry = nextExpiry(extras)

  return (
    // Sem fundo chapado: é o <Ambient/> do shell que pinta atrás, e é ele que
    // dá ao vidro algo para refratar.
    <div style={{
      flex: 1, height: '100%', overflowY: 'auto',
      fontFamily: "'Geist', system-ui, sans-serif", letterSpacing: '-0.011em',
    }}>
      <div style={{ maxWidth: 960, margin: '0 auto', padding: '64px 32px 96px' }}>

        {/* ── 0. Retorno do checkout ─────────────────────────────────────── */}
        {notice && (
          <div
            className={notice.kind === 'ok' ? undefined : 'spn-glass'}
            style={{
              display: 'flex', alignItems: 'flex-start', gap: 10,
              // Verde é ESTADO: "pago" é um estado, não uma ação — por isso
              // continua verde. "Processando" não é estado de sucesso: vidro.
              background: notice.kind === 'ok' ? 'var(--color-accent-bg)' : undefined,
              border: notice.kind === 'ok' ? '0.5px solid var(--color-accent-border)' : undefined,
              borderRadius: 'var(--r-card)', padding: '14px 18px', marginBottom: 24,
            }}
          >
            <span style={{
              fontSize: 10, fontWeight: 600, letterSpacing: '0.18em',
              textTransform: 'uppercase', whiteSpace: 'nowrap', paddingTop: 2,
              color: notice.kind === 'ok'
                ? 'var(--color-accent)'
                : 'var(--color-text-tertiary)',
            }}>
              {notice.kind === 'ok' ? 'pago' : 'processando'}
            </span>
            <span style={{
              fontSize: 12.5, lineHeight: 1.6, letterSpacing: '-0.005em',
              color: 'var(--color-text-primary)',
            }}>
              {notice.message}
            </span>
          </div>
        )}

        {canceled && !notice && <div className="spn-glass" style={{ borderRadius: 'var(--r-card)', padding: '18px 20px', marginBottom: 24 }}>
          <p style={{ margin: 0, color: 'var(--color-text-primary)', fontSize: 13, lineHeight: 1.6 }}>
            Sua assinatura não foi concluída. Se ficou alguma dúvida sobre planos ou pagamento, podemos ajudar.
          </p>
          <a href={supportWhatsAppUrl('Oi! Voltei da página de assinatura da SpaceNode e gostaria de tirar uma dúvida.')}
            target="_blank" rel="noopener noreferrer" className="spn-ghost"
            style={{ display: 'inline-flex', marginTop: 12, padding: '10px 14px', textDecoration: 'none' }}>
            Conversar no WhatsApp
          </a>
        </div>}

        {/* ── 1. Saldo atual ─────────────────────────────────────────────── */}
        <Section>
          <SectionLabel>saldo</SectionLabel>
          <div className="spn-glass" style={{
            borderRadius: 'var(--r-card)', padding: '28px 32px',
            display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 28,
          }}>
            <BalanceItem
              label="Nodes mensais"
              value={balance.plan}
              detail={
                inGrace
                  ? `expiram em ${graceLeft} dia${graceLeft === 1 ? '' : 's'}`
                  : `${getPlanDisplayName(plan)} · acumulam a cada renovação`
              }
            />
            <BalanceItem
              label="Nodes extras"
              value={balance.extra}
              detail={
                balance.extra > 0
                  ? `${extras.length} crédito${extras.length === 1 ? '' : 's'} · ${extraExpiry ? `próximo vence em ${formatDay(extraExpiry)}` : 'sem validade'}`
                  : `válidos por ${EXTRA_NODES_VALIDITY_MONTHS} meses`
              }
            />
            <BalanceItem label="Total disponível" value={balance.total} detail="nodes" green />
          </div>

          {/* Extrato dos packs: uma linha em vez de uma tabela sempre aberta. */}
          {extras.length > 0 && (
            <SettingGroup>
              <SettingRow
                icon={<RowIcon name="scale" />}
                title="Meus créditos extras"
                value={summarize([
                  `${extras.length} crédito${extras.length === 1 ? '' : 's'}`,
                  `${balance.extra.toLocaleString('pt-BR')} nodes restantes`,
                ])}
                onOpen={() => setExtractOpen(true)}
                controls="billing-extrato"
              />
            </SettingGroup>
          )}

          {/* A regra do acúmulo, onde o usuário olha o saldo. Mesmo tratamento
              da nota de workspace logo abaixo — as duas são rodapé do saldo. */}
          {inGrace ? (
            <p style={{
              fontSize: 12.5, color: 'var(--color-text-secondary)',
              lineHeight: 1.6, letterSpacing: '-0.005em', marginTop: 12,
            }}>
              Sua assinatura foi encerrada. Os Nodes que você já tinha continuam
              disponíveis por mais <strong style={{ color: 'var(--color-text-primary)' }}>
              {graceLeft} dia{graceLeft === 1 ? '' : 's'}</strong> — depois disso o
              saldo mensal expira. Reassine dentro do prazo e o saldo é preservado
              integralmente. A assinatura nova segue a regra atual: o saldo do
              plano expira quando ela terminar.
            </p>
          ) : (
            <p style={{
              fontSize: 12.5, color: 'var(--color-text-tertiary)',
              lineHeight: 1.6, letterSpacing: '-0.005em', marginTop: 12,
            }}>
              {legacyNodesRule
                ? `${NODES_ROLLOVER_COPY} ${NODES_LEGACY_GRACE_PERSONAL_COPY}`
                : NODES_POLICY_COPY}
            </p>
          )}

          {pooled && (
            <p style={{
              fontSize: 12.5, color: 'var(--color-text-tertiary)',
              lineHeight: 1.6, letterSpacing: '-0.005em', marginTop: 12,
            }}>
              Você faz parte de um workspace — este é o saldo da conta principal,
              compartilhado por toda a equipe.
            </p>
          )}
        </Section>

        {/* ── 2. Plano ───────────────────────────────────────────────────── */}
        <Section>
          <SectionLabel>plano</SectionLabel>
          {highlightedPlan && <div className="spn-glass" style={{ padding: '16px 18px', borderRadius: 'var(--r-card)', marginBottom: 18 }}>
            <strong style={{ fontSize: 16, fontWeight: 560 }}>Continue nos próximos projetos.</strong>
            <p style={{ fontSize: 12, lineHeight: 1.6, color: 'var(--color-text-secondary)', margin: '8px 0 0' }}>
              O Essence está destacado abaixo para criar todo mês. Confira o valor mensal e compare os planos.
              O pagamento só abre quando você clicar em assinar; você confirma a compra no checkout.
            </p>
          </div>}
          <div style={{ display: 'flex', gap: 12, marginBottom: 18, alignItems: 'center', flexWrap: 'wrap' }}>
            {/* Mensal/anual reconfigura todo preço abaixo: é o eixo da tela e
                fica na superfície, como segmentado. */}
            {ANNUAL_ON_SALE && (
              <Segmented
                label="Ciclo de cobrança"
                value={billing}
                onChange={setBilling}
                items={[{ value: 'monthly', label: 'Mensal' }, { value: 'annual', label: `Anual · ${ANNUAL_DISCOUNT_PERCENT}% de desconto` }]}
              />
            )}
            <span style={{ fontSize: 11, color: 'var(--color-text-tertiary)' }}>
              Plano atual: <strong style={{ color: 'var(--color-text-primary)' }}>{getPlanDisplayName(plan)}{isLegacyPlan && ` · ${legacyBadge}`}</strong>
              {currentContract?.grandfathered && ' · Seu valor anterior está preservado enquanto esta assinatura permanecer ativa.'}
            </span>
            {canManage && (
              <button
                onClick={handlePortal}
                disabled={loading === 'portal'}
                style={{
                  background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                  fontSize: 11, color: 'var(--color-text-secondary)',
                  textDecoration: 'underline', textUnderlineOffset: 2,
                  letterSpacing: '-0.005em', fontFamily: 'inherit',
                }}
              >
                {loading === 'portal' ? 'Abrindo…' : 'Gerenciar assinatura →'}
              </button>
            )}
            {asaasContract?.endsAt && (
              <span style={{ fontSize: 11, color: 'var(--color-text-tertiary)' }}>
                Anual pago até {new Date(asaasContract.endsAt).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}
                {asaasContract.installments && asaasContract.installments > 1 ? ` · ${asaasContract.installments}x no cartão` : ''}
              </span>
            )}
          </div>
          {showOffer && (
            <div style={{
              display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
              background: 'var(--color-accent-bg)',
              border: '0.5px solid var(--color-accent-border)',
              borderRadius: 'var(--r-card)', padding: '14px 18px', marginBottom: 14,
            }}>
              <span style={{
                fontSize: 10, fontWeight: 600, letterSpacing: '0.18em',
                textTransform: 'uppercase', color: 'var(--color-accent)',
              }}>
                {LAUNCH_OFFER_HEADLINE}
              </span>
              <span style={{ fontSize: 12.5, color: 'var(--color-text-primary)', letterSpacing: '-0.005em' }}>
                {LAUNCH_OFFER_PITCH}
              </span>
              <span style={{ fontSize: 11, color: 'var(--color-text-tertiary)', marginLeft: 'auto' }}>
                até {launchOfferDeadlineLabel()}
              </span>
            </div>
          )}
          {isLegacyPlan && legacyPlan && (
            <div className="spn-glass" style={{
              borderRadius: 'var(--r-card)', padding: '14px 18px', marginBottom: 14,
              fontSize: 12.5, color: 'var(--color-text-secondary)',
              lineHeight: 1.6, letterSpacing: '-0.005em',
            }}>
              O plano <strong style={{ color: 'var(--color-text-primary)' }}>{legacyPlan.name}</strong> foi
              aposentado para novas assinaturas, mas o seu segue valendo: os{' '}
              {legacyPlan.nodes.toLocaleString('pt-BR')} nodes mensais e todos os benefícios
              continuam até você trocar de plano ou cancelar. Se cancelar, não será possível
              contratar o {legacyPlan.name} novamente — a próxima assinatura escolhe entre{' '}
              {SELLABLE_PLANS.map(p => p.name).join(', ')}.
            </div>
          )}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
            gap: 12, alignItems: 'stretch',
          }}>
            {SELLABLE_PLANS.map(p => {
              const isCurrentPlan = p.id === plan
              // "Atual" como estado (sem botão), salvo quando dá para passar
              // este mesmo plano para o anual.
              const current = isCurrentPlan && !canGoAnnual
              const price = billing === 'annual' ? p.annualMonthlyPrice : p.monthlyPrice
              return (
                <div key={p.id} id={`plan-${p.id}`} className="spn-glass" style={{
                  borderRadius: 'var(--r-card)', padding: '20px 18px',
                  // Verde marca o plano ATUAL — estado, nunca ação.
                  borderColor: current ? 'var(--color-accent)' : highlightedPlan === p.id ? 'var(--color-text-primary)' : undefined,
                  scrollMarginTop: 24,
                  display: 'flex', flexDirection: 'column',
                }}>
                  <div className="spn-field-label">
                    {p.name}{isCurrentPlan && <span style={{ color: 'var(--color-accent)', marginLeft: 6 }}>· {current ? 'atual' : 'seu plano no mensal'}</span>}
                  </div>
                  {highlightedPlan === p.id && <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: '0 0 10px' }}>Escolhido no seu resultado</p>}
                  <div style={{ fontSize: 28, fontWeight: 500, color: 'var(--color-text-primary)', letterSpacing: '-0.04em', marginBottom: 2, fontVariantNumeric: 'tabular-nums' }}>
                    {p.nodes.toLocaleString('pt-BR')}
                    <span style={{ fontSize: 10, color: 'var(--color-text-tertiary)', marginLeft: 4, fontWeight: 400 }}>nodes/mês</span>
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--color-text-primary)', fontWeight: 500, marginBottom: 4 }}>
                    {current ? (currentContract ? `R$ ${formatBRL(currentContract.amount)}` : 'Consulte seu valor contratado') : `R$ ${formatBRL(showOffer ? launchOfferPrice(price) : price)}`}
                    <span style={{ fontSize: 10, color: 'var(--color-text-tertiary)', fontWeight: 400 }}>{current ? (currentContract ? (currentContract.billing === 'annual' ? '/ano' : '/mês') : '') : '/mês'}</span>
                    {showOffer && (
                      <span style={{
                        fontSize: 11, fontWeight: 400, marginLeft: 6,
                        textDecoration: 'line-through', color: 'var(--color-text-tertiary)',
                      }}>
                        R$ {formatBRL(price)}
                      </span>
                    )}
                  </div>
                  {showOffer && (
                    <div style={{ fontSize: 10, color: 'var(--color-text-tertiary)', marginBottom: 12 }}>
                      <span style={{ color: 'var(--color-accent)', fontWeight: 500 }}>no 1º mês</span>
                      {' '}· depois R$ {formatBRL(price)}/mês
                    </div>
                  )}
                  {billing === 'annual' && !current && (
                    <div style={{ fontSize: 10, color: 'var(--color-text-tertiary)', marginBottom: 12, lineHeight: 1.5 }}>
                      {ASAAS_CHECKOUT_ENABLED
                        ? <>R$ {formatBRL(p.annualTotal)} à vista no Pix ou em até 12x de R$ {formatBRL(p.annualTotal / 12)} no cartão, sem juros</>
                        : <>R$ {formatBRL(p.annualTotal)} cobrado uma vez por ano</>}
                    </div>
                  )}
                  <p style={{ fontSize: 11, color: 'var(--color-text-tertiary)', lineHeight: 1.5, flex: 1, margin: '8px 0 16px' }}>
                    {p.description}
                  </p>
                  {current ? (
                    // Plano atual não é botão: é um estado. Um botão morto é
                    // uma promessa de ação que não existe.
                    <div style={{
                      textAlign: 'center', padding: '11px 14px', borderRadius: 'var(--r-inner)',
                      fontSize: 12, fontWeight: 500,
                      background: 'var(--color-accent-bg)', color: 'var(--color-accent)',
                    }}>
                      plano atual
                    </div>
                  ) : (
                    <button
                      className="spn-cta"
                      onClick={() => handlePlan(p.id)}
                      disabled={loading !== null}
                      style={{ opacity: loading && loading !== `plan-${p.id}` ? 0.5 : undefined }}
                    >
                      {loading === `plan-${p.id}`
                        ? 'redirecionando…'
                        : isCurrentPlan ? 'passar para o anual' : `assinar ${p.name.toLowerCase()}`}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
          <p style={{
            fontSize: 11, color: 'var(--color-text-tertiary)',
            lineHeight: 1.6, marginTop: 12,
          }}>
            {NODES_ROLLOVER_COPY} O que não for usado no mês entra no saldo do mês seguinte. {NODES_GRACE_COPY}
          </p>
        </Section>

        {/* ── 3. Nodes extras ────────────────────────────────────────────── */}
        <Section>
          <SectionLabel>nodes extras · avulsos, válidos por {EXTRA_NODES_VALIDITY_MONTHS} meses</SectionLabel>
          {isExtraBlocked ? (
            <div className="spn-empty">
              <strong style={{ color: 'var(--color-text-primary)', fontWeight: 500 }}>
                Nodes extras disponíveis para assinantes.
              </strong>
              <br />
              Assine qualquer plano para comprar nodes avulsos, válidos por {EXTRA_NODES_VALIDITY_MONTHS} meses.
            </div>
          ) : (
            <>
              <p style={{ fontSize: 11, color: 'var(--color-text-tertiary)', marginBottom: 14, lineHeight: 1.5 }}>
                Pague uma vez e use quando precisar. {EXTRA_NODES_VALIDITY_COPY} São consumidos automaticamente quando os Nodes mensais acabarem.
              </p>
              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                gap: 12,
              }}>
                {EXTRA_NODE_PACKS.map(pack => (
                  <div key={pack.id} className="spn-glass" style={{
                    borderRadius: 'var(--r-card)', padding: 18,
                    display: 'flex', flexDirection: 'column',
                  }}>
                    <div className="spn-field-label">{pack.name}</div>
                    <div style={{ fontSize: 22, fontWeight: 500, color: 'var(--color-text-primary)', letterSpacing: '-0.04em', marginBottom: 2, fontVariantNumeric: 'tabular-nums' }}>
                      {pack.nodes.toLocaleString('pt-BR')}
                      <span style={{ fontSize: 10, color: 'var(--color-text-tertiary)', marginLeft: 4, fontWeight: 400 }}>nodes</span>
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--color-text-primary)', fontWeight: 500, marginBottom: 12 }}>
                      R$ {pack.price}
                    </div>
                    <div style={{ fontSize: 10, color: 'var(--color-text-tertiary)', marginBottom: 14 }}>
                      {EXTRA_NODES_VALIDITY_SHORT} · R$ {pack.pricePerNode.toFixed(3)}/node
                      {ASAAS_CHECKOUT_ENABLED && <><br />Pix ou cartão</>}
                    </div>
                    {/* Secundário ao plano: o avulso é a saída de quem já
                        assina, não a decisão principal desta tela. */}
                    <button
                      className="spn-ghost"
                      onClick={() => handleExtra(pack.id)}
                      disabled={loading !== null}
                      style={{
                        marginTop: 'auto', width: '100%',
                        opacity: loading && loading !== `extra-${pack.id}` ? 0.5 : undefined,
                      }}
                    >
                      {loading === `extra-${pack.id}` ? 'redirecionando…' : 'comprar'}
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </Section>

        {error && <div className="spn-error" style={{ marginTop: 16 }}>{error}</div>}

        <p style={{ marginTop: 32, textAlign: 'center', fontSize: 11, color: 'var(--color-text-quaternary)', lineHeight: 1.7 }}>
          {ASAAS_CHECKOUT_ENABLED
            ? 'Mensal no cartão, pelo Stripe: cancele quando quiser. Anual e nodes extras no Pix ou no cartão, pelo Asaas.'
            : 'Cobranças seguras pelo Stripe. Cancele quando quiser.'}
        </p>
      </div>

      {/* ── Extrato dos packs ─────────────────────────────────────────────── */}
      <Sheet open={extractOpen} title="Meus créditos extras" onClose={() => setExtractOpen(false)}>
        <div className="spn-group spn-glass" id="billing-extrato">
          {extras.map((p) => {
            const expiring = hasExpiry(p.expires_at)
            const days = expiring ? daysUntil(p.expires_at) : 0
            const pct  = p.nodes_initial > 0 ? (p.nodes_remaining / p.nodes_initial) * 100 : 0
            return (
              <div key={p.id} style={{ padding: '14px 16px', borderBottom: '0.5px solid var(--glass-line)' }}>
                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--color-text-primary)' }}>
                    {p.source_type === 'referral' ? `Indicação · ${p.pack_size.toLocaleString('pt-BR')} Nodes` : `Pack ${p.pack_size.toLocaleString('pt-BR')}`}
                  </span>
                  <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--color-text-primary)', fontVariantNumeric: 'tabular-nums' }}>
                    {p.nodes_remaining.toLocaleString('pt-BR')}
                    <span style={{ fontSize: 10, color: 'var(--color-text-tertiary)', marginLeft: 4, fontWeight: 400 }}>
                      / {p.nodes_initial.toLocaleString('pt-BR')}
                    </span>
                  </span>
                </div>
                <div style={{ height: 2, background: 'var(--glass-line-strong)', borderRadius: 2, margin: '8px 0 6px', overflow: 'hidden' }}>
                  {/* Verde = quanto ainda existe. Estado, não ação. */}
                  <div style={{ height: '100%', width: `${pct}%`, background: 'var(--color-accent)', borderRadius: 2 }} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 11, color: 'var(--color-text-tertiary)' }}>
                  <span>{p.source_type === 'referral' ? 'Recebido' : 'Comprado'} em {new Date(p.purchased_at).toLocaleDateString('pt-BR')}</span>
                  <span>
                    {!expiring
                      ? 'Sem validade'
                      : days > 60
                        ? <>Vale até <strong style={{ color: 'var(--color-text-primary)' }}>{formatDay(p.expires_at)}</strong></>
                        : <>Expira em <strong style={{ color: days <= 7 ? 'var(--color-error)' : 'var(--color-text-primary)' }}>{days} dia{days === 1 ? '' : 's'}</strong></>}
                  </span>
                </div>
              </div>
            )
          })}
        </div>
        <p className="spn-hint">
          Os nodes mensais do plano são usados primeiro. Depois, os packs: primeiro
          o que vence antes, e os sem validade por último.
        </p>
      </Sheet>
    </div>
  )
}

// ── Helpers de UI ────────────────────────────────────────────────────────────

function Section({ children }: { children: React.ReactNode }) {
  return <section style={{ marginBottom: 40, display: 'grid', gap: 12 }}>{children}</section>
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <div className="spn-field-label" style={{ marginBottom: 0 }}>{children}</div>
}

function BalanceItem({ label, value, detail, green = false }: {
  label: string; value: number; detail: string; green?: boolean
}) {
  return (
    <div>
      <div style={{ fontSize: 10, color: 'var(--color-text-tertiary)', letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: 6 }}>
        {label}
      </div>
      <div style={{
        fontSize: 28, fontWeight: 500, color: green ? 'var(--color-accent)' : 'var(--color-text-primary)',
        letterSpacing: '-0.03em', fontVariantNumeric: 'tabular-nums',
      }}>
        {value.toLocaleString('pt-BR')}
      </div>
      <div style={{ fontSize: 11, color: 'var(--color-text-tertiary)', marginTop: 2 }}>{detail}</div>
    </div>
  )
}
