'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ANNUAL_BILLING_ENABLED, ANNUAL_DISCOUNT_PERCENT, SELLABLE_PLANS, getPlanById, isSellablePlanId, type PaidPlanId, type PlanId, type BillingCycle } from '@/lib/plans'
import { clearIntentCookie } from '@/lib/analytics/attribution'
import { track } from '@/lib/analytics/client'
import { POST_RESULT_VERSION } from '@/lib/onboarding/post-result'
import { getPlanDisplayName } from '@/lib/plan-display'
import { supportWhatsAppUrl } from '@/lib/support'
import { EXTRA_NODE_PACKS, type ExtraPackSize } from '@/lib/extra-nodes'
import { ASAAS_CHECKOUT_ENABLED } from '@/lib/asaas/flags'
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
import styles from './Billing.module.css'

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

/** Onde a falha aparece: perto do botão que a causou, não no pé da página. */
type ErrorAt = 'plan' | 'extra' | 'portal'

/** O anual aparece quando o Stripe o vende ou quando o Asaas está ligado. */
const ANNUAL_ON_SALE = ANNUAL_BILLING_ENABLED || ASAAS_CHECKOUT_ENABLED

/** O plano em destaque para quem ainda não assina (selo "Mais escolhido"). */
const RECOMMENDED_PLAN_ID = SELLABLE_PLANS.find(p => p.recommended)?.id ?? null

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

const nodes = (value: number) => value.toLocaleString('pt-BR')
const plural = (count: number, one: string, many: string) => (count === 1 ? one : many)
const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ')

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
  const planName     = getPlanDisplayName(plan)
  const isPaid       = plan !== 'free' && Boolean(legacyPlan)
  const [billing, setBilling] = useState<BillingCycle>('monthly')
  const [loading, setLoading] = useState<string | null>(null)
  const [error,   setError]   = useState<{ at: ErrorAt; message: string } | null>(null)

  const handlePlan = async (id: PaidPlanId, cycle: BillingCycle = billing, resumed = false) => {
    setLoading(`plan-${id}`); setError(null)
    const r = await startCheckout({ type: 'plan', id, billing: cycle, resume: resumed || undefined })
    if (r.error) { setError({ at: 'plan', message: r.error }); setLoading(null); return }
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
    if (r.error) { setError({ at: 'extra', message: r.error }); setLoading(null); return }
    if (r.url) window.location.assign(r.url)
  }
  // Billing Portal do Stripe — trocar cartão, ver faturas, cancelar.
  // Só para o pagador (membro de workspace não tem assinatura própria).
  const handlePortal = async () => {
    setLoading('portal'); setError(null)
    const res = await fetch('/api/stripe/portal', { method: 'POST' })
    if (res.status === 401) { window.location.href = '/login'; return }
    const r = await res.json() as { url?: string; error?: string }
    if (r.error) { setError({ at: 'portal', message: r.error }); setLoading(null); return }
    if (r.url) window.location.assign(r.url)
  }
  // O anual do Asaas não tem portal (nem renovação automática): a linha do
  // plano mostra até quando ele vale, e mudanças passam pelo suporte.
  const asaasContract = currentContract?.provider === 'asaas' ? currentContract : null
  const canManage = plan !== 'free' && !pooled && !asaasContract
  // Assinante do mensal olhando o anual: a linha do plano atual vira opção de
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
  // A faixa azul da lista: o plano vindo do resultado, o do assinante, ou o
  // recomendado para quem ainda não assina. O botão cheio vai nela.
  const focusId = highlightedPlan ?? (isSellablePlanId(plan) ? plan : RECOMMENDED_PLAN_ID)
  const showControls = ANNUAL_ON_SALE || canManage || Boolean(asaasContract?.endsAt) || Boolean(currentContract?.grandfathered)

  return (
    // A área inteira pinta o próprio fundo (preto no escuro, off-white no claro):
    // a identidade do 3.0 não usa o vidro nem o papel de parede do shell.
    <div className={styles.page}>
      <div className={styles.wrap}>

        {/* ── Retorno do checkout ─────────────────────────────────────────── */}
        {notice && (
          <div className={cx(styles.callout, notice.kind === 'ok' && styles.calloutActive)} role="status">
            <p className={styles.eyebrow}>{notice.kind === 'ok' ? 'Pago' : 'Processando'}</p>
            <p>{notice.message}</p>
          </div>
        )}

        {canceled && !notice && (
          <div className={styles.callout}>
            <p className={styles.eyebrow}>Não concluída</p>
            <p>Sua assinatura não foi concluída. Se ficou alguma dúvida sobre planos ou pagamento, podemos ajudar.</p>
            <a
              href={supportWhatsAppUrl('Oi! Voltei da página de assinatura da SpaceNode e gostaria de tirar uma dúvida.')}
              target="_blank" rel="noopener noreferrer" className={styles.linkCta}
            >
              Conversar no WhatsApp <span aria-hidden="true">→</span>
            </a>
          </div>
        )}

        {/* ── 1. Saldo ────────────────────────────────────────────────────── */}
        <section className={styles.section} aria-labelledby="billing-saldo">
          <h1 id="billing-saldo" className={styles.eyebrow}>Saldo</h1>
          <div className={styles.facts}>
            <div className={styles.fact}>
              <strong>{nodes(balance.total)}</strong>
              <span><b>nodes disponíveis</b></span>
            </div>
            <div className={styles.fact}>
              <strong>{nodes(balance.plan)}</strong>
              <span>
                <b>do plano</b>
                {inGrace
                  ? <> · <em className={styles.warn}>{`expiram em ${graceLeft} ${plural(graceLeft, 'dia', 'dias')}`}</em></>
                  : isPaid ? ` · ${planName} · acumulam a cada renovação` : ` · ${planName}`}
              </span>
            </div>
            <div className={styles.fact}>
              <strong>{nodes(balance.extra)}</strong>
              <span>
                <b>extras</b>
                {balance.extra > 0
                  ? ` · ${extras.length} ${plural(extras.length, 'crédito', 'créditos')} · ${extraExpiry ? `próximo vence em ${formatDay(extraExpiry)}` : 'sem validade'}`
                  : ` · válidos por ${EXTRA_NODES_VALIDITY_MONTHS} meses`}
              </span>
            </div>
          </div>

          {/* Extrato dos packs: abre no lugar, em vez de uma tabela sempre aberta. */}
          {extras.length > 0 && (
            <details className={styles.ledger}>
              <summary>
                Meus créditos extras
                <small>{`${extras.length} ${plural(extras.length, 'crédito', 'créditos')} · ${nodes(balance.extra)} nodes restantes`}</small>
                <span className={styles.plus} aria-hidden="true" />
              </summary>
              <ul className={styles.ledgerList}>
                {extras.map((p) => {
                  const expiring = hasExpiry(p.expires_at)
                  const days = expiring ? daysUntil(p.expires_at) : 0
                  const pct  = p.nodes_initial > 0 ? (p.nodes_remaining / p.nodes_initial) * 100 : 0
                  return (
                    <li key={p.id} className={styles.ledgerItem}>
                      <span>{p.source_type === 'referral' ? `Indicação · ${nodes(p.pack_size)} nodes` : `Pack ${nodes(p.pack_size)}`}</span>
                      <span>{nodes(p.nodes_remaining)} <small>{`/ ${nodes(p.nodes_initial)}`}</small></span>
                      <div className={styles.bar} aria-hidden="true"><i style={{ width: `${pct}%` }} /></div>
                      <small>{`${p.source_type === 'referral' ? 'Recebido' : 'Comprado'} em ${new Date(p.purchased_at).toLocaleDateString('pt-BR')}`}</small>
                      <small>
                        {!expiring
                          ? 'Sem validade'
                          : days > 60
                            ? <>Vale até <strong>{formatDay(p.expires_at)}</strong></>
                            : <>Expira em <strong className={days <= 7 ? styles.warn : undefined}>{`${days} ${plural(days, 'dia', 'dias')}`}</strong></>}
                      </small>
                    </li>
                  )
                })}
              </ul>
              <p className={styles.ledgerHint}>
                Os nodes mensais do plano são usados primeiro. Depois, os packs: primeiro
                o que vence antes, e os sem validade por último.
              </p>
            </details>
          )}

          {/* A regra do acúmulo, onde o usuário olha o saldo. */}
          {inGrace ? (
            <p className={styles.note}>
              Sua assinatura foi encerrada. Os nodes que você já tinha continuam
              disponíveis por mais <strong>{`${graceLeft} ${plural(graceLeft, 'dia', 'dias')}`}</strong>. Depois
              disso, o saldo mensal expira. Reassine dentro do prazo e o saldo é preservado
              integralmente. A assinatura nova segue a regra atual: o saldo do plano expira
              quando ela terminar.
            </p>
          ) : (
            <p className={styles.note}>
              {legacyNodesRule
                ? `${NODES_ROLLOVER_COPY} ${NODES_LEGACY_GRACE_PERSONAL_COPY}`
                : NODES_POLICY_COPY}
            </p>
          )}

          {pooled && (
            <p className={styles.note}>
              Você faz parte de um workspace: este é o saldo da conta principal,
              compartilhado por toda a equipe.
            </p>
          )}
        </section>

        {/* ── 2. Plano ────────────────────────────────────────────────────── */}
        <section className={styles.section} style={{ animationDelay: '80ms' }} aria-labelledby="billing-plano">
          <p className={styles.eyebrow}>Plano</p>
          <h2 id="billing-plano" className={styles.title}>
            {isPaid
              ? <>{pooled ? `Sua equipe está no ${planName}.` : `Você está no ${planName}.`}<span>{isLegacyPlan ? `${legacyBadge}. Compare os planos.` : 'Compare os planos.'}</span></>
              : <>Escolha o plano.<span>Para o seu volume de projetos.</span></>}
          </h2>

          {showControls && (
            <div className={styles.controls}>
              {/* Mensal/anual reconfigura todo preço abaixo: é o eixo da lista. */}
              {ANNUAL_ON_SALE && (
                <div className={styles.billing} role="radiogroup" aria-label="Ciclo de cobrança">
                  <button type="button" role="radio" aria-checked={billing === 'monthly'} onClick={() => setBilling('monthly')}>
                    Mensal
                  </button>
                  <button type="button" role="radio" aria-checked={billing === 'annual'} onClick={() => setBilling('annual')}>
                    Anual <em>{`−${ANNUAL_DISCOUNT_PERCENT}%`}</em>
                  </button>
                </div>
              )}
              {asaasContract?.endsAt && (
                <span className={styles.contract}>
                  {`Anual pago até ${formatDay(asaasContract.endsAt)}`}
                  {asaasContract.installments && asaasContract.installments > 1 ? ` · ${asaasContract.installments}x no cartão` : ''}
                </span>
              )}
              {currentContract?.grandfathered && (
                <span className={styles.contract}>Seu valor anterior está preservado enquanto esta assinatura permanecer ativa.</span>
              )}
              {canManage && (
                <button type="button" className={styles.linkCta} onClick={handlePortal} disabled={loading === 'portal'}>
                  {loading === 'portal' ? 'Abrindo…' : <>Gerenciar assinatura <span aria-hidden="true">→</span></>}
                </button>
              )}
            </div>
          )}
          {error?.at === 'portal' && <p className={styles.error} role="alert">{error.message}</p>}

          {highlightedPlan && (
            <div className={cx(styles.callout, styles.calloutActive)}>
              <p>
                <strong>Continue nos próximos projetos.</strong>{' '}
                <span>
                  O Essence está destacado abaixo para criar todo mês. Confira o valor mensal e compare os planos.
                  O pagamento só abre quando você clicar em assinar; você confirma a compra no checkout.
                </span>
              </p>
            </div>
          )}
          {showOffer && (
            <div className={cx(styles.callout, styles.calloutActive)}>
              <p className={styles.eyebrow}>{LAUNCH_OFFER_HEADLINE}</p>
              <p>{LAUNCH_OFFER_PITCH} <span>{`até ${launchOfferDeadlineLabel()}`}</span></p>
            </div>
          )}
          {isLegacyPlan && legacyPlan && (
            <div className={styles.callout}>
              <p>
                O plano <strong>{legacyPlan.name}</strong> foi aposentado para novas assinaturas,
                mas o seu segue valendo: os {nodes(legacyPlan.nodes)} nodes mensais e todos os
                benefícios continuam até você trocar de plano ou cancelar. Se cancelar, não será
                possível contratar o {legacyPlan.name} novamente; a próxima assinatura escolhe
                entre {SELLABLE_PLANS.map(p => p.name).join(', ')}.
              </p>
            </div>
          )}

          <ul className={styles.planList}>
            {SELLABLE_PLANS.map(p => {
              const isCurrentPlan = p.id === plan
              // "Atual" como estado (sem botão), salvo quando dá para passar
              // este mesmo plano para o anual.
              const current = isCurrentPlan && !canGoAnnual
              const annual  = billing === 'annual'
              const price   = annual ? p.annualMonthlyPrice : p.monthlyPrice
              const focus   = p.id === focusId
              const busy    = loading === `plan-${p.id}`
              return (
                <li key={p.id} id={`plan-${p.id}`} className={cx(styles.plan, focus && styles.planFocus)}>
                  <div className={styles.planName}>
                    <div className={styles.planHead}>
                      <strong>{p.name}</strong>
                      {isCurrentPlan && <em className={styles.tag}>{current ? 'Atual' : 'Seu plano no mensal'}</em>}
                      {!isCurrentPlan && p.recommended && <em className={cx(styles.tag, styles.tagRec)}>Mais escolhido</em>}
                      {highlightedPlan === p.id && <em className={styles.tag}>Escolhido no seu resultado</em>}
                    </div>
                    <span>{p.description}</span>
                  </div>
                  <div className={styles.planNodes}>
                    {nodes(p.nodes)} <small>nodes/mês</small>
                  </div>
                  <div className={styles.planPrice}>
                    {current ? (
                      // O valor contratado vem da cobrança, não da vitrine.
                      currentContract
                        ? <>{`R$ ${formatBRL(currentContract.amount)}`} <small>{currentContract.billing === 'annual' ? '/ano' : '/mês'}</small></>
                        : <small>Consulte seu valor contratado</small>
                    ) : (
                      <>
                        {(annual || showOffer) && <s>{`R$ ${formatBRL(p.monthlyPrice)}`}</s>}
                        {`R$ ${formatBRL(showOffer ? launchOfferPrice(price) : price)}`} <small>/mês</small>
                        {showOffer && <span><b>no 1º mês</b>{` · depois R$ ${formatBRL(price)}/mês`}</span>}
                        {annual && (
                          <span>
                            {ASAAS_CHECKOUT_ENABLED
                              ? `R$ ${formatBRL(p.annualTotal)} à vista no Pix ou em até 12x de R$ ${formatBRL(p.annualTotal / 12)} no cartão, sem juros`
                              : `R$ ${formatBRL(p.annualTotal)} cobrado uma vez por ano`}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                  <div className={styles.planAction}>
                    {current ? (
                      // Plano atual não é botão: é um estado. Um botão morto é
                      // uma promessa de ação que não existe.
                      <span className={styles.state}>Plano atual</span>
                    ) : (
                      <button
                        type="button"
                        className={cx(focus ? styles.ctaSolid : styles.ctaGhost, loading !== null && !busy && styles.dimmed)}
                        onClick={() => handlePlan(p.id)}
                        disabled={loading !== null}
                        aria-label={isCurrentPlan ? `Passar o ${p.name} para o anual` : `Assinar o ${p.name}`}
                      >
                        {busy ? 'Redirecionando…' : isCurrentPlan ? 'Passar para o anual' : 'Assinar'}
                      </button>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
          {error?.at === 'plan' && <p className={styles.error} role="alert">{error.message}</p>}
          <p className={styles.fineprint}>
            {`${NODES_ROLLOVER_COPY} O que não for usado no mês entra no saldo do mês seguinte. ${NODES_GRACE_COPY}`}
          </p>
        </section>

        {/* ── 3. Nodes extras ─────────────────────────────────────────────── */}
        <section className={styles.section} style={{ animationDelay: '160ms' }} aria-labelledby="billing-extras">
          <p className={styles.eyebrow}>Nodes extras</p>
          <h2 id="billing-extras" className={styles.title}>
            Mais nodes.<span>{`Válidos por ${EXTRA_NODES_VALIDITY_MONTHS} meses.`}</span>
          </h2>
          {isExtraBlocked ? (
            <p className={styles.note}>
              <strong>Nodes extras são para assinantes.</strong>{' '}
              {`Assine qualquer plano para comprar nodes avulsos, válidos por ${EXTRA_NODES_VALIDITY_MONTHS} meses.`}
            </p>
          ) : (
            <>
              <div className={styles.packs}>
                {EXTRA_NODE_PACKS.map(pack => {
                  const busy = loading === `extra-${pack.id}`
                  return (
                    <div key={pack.id} className={styles.pack}>
                      <strong>{nodes(pack.nodes)}<small>nodes</small></strong>
                      <div className={styles.packPrice}>{`R$ ${formatBRL(pack.price)}`}</div>
                      <p>
                        {`R$ ${pack.pricePerNode.toLocaleString('pt-BR', { minimumFractionDigits: 3 })} por node · ${EXTRA_NODES_VALIDITY_SHORT.toLowerCase()}`}
                        {ASAAS_CHECKOUT_ENABLED && <><br />Pix ou cartão</>}
                      </p>
                      {/* Secundário ao plano: o avulso é a saída de quem já
                          assina, não a decisão principal desta tela. */}
                      <button
                        type="button"
                        className={cx(styles.ctaGhost, loading !== null && !busy && styles.dimmed)}
                        onClick={() => handleExtra(pack.id)}
                        disabled={loading !== null}
                        aria-label={`Comprar ${nodes(pack.nodes)} nodes`}
                      >
                        {busy ? 'Redirecionando…' : 'Comprar'}
                      </button>
                    </div>
                  )
                })}
              </div>
              {error?.at === 'extra' && <p className={styles.error} role="alert">{error.message}</p>}
              <p className={styles.fineprint}>
                {`${EXTRA_NODES_VALIDITY_COPY} São consumidos automaticamente quando os nodes mensais acabam.`}
              </p>
            </>
          )}
        </section>

        <p className={styles.foot}>
          {ASAAS_CHECKOUT_ENABLED
            ? 'Mensal no cartão, pelo Stripe: cancele quando quiser. Anual e nodes extras no Pix ou no cartão, pelo Asaas.'
            : 'Cobranças seguras pelo Stripe. Cancele quando quiser.'}
        </p>
      </div>
    </div>
  )
}
