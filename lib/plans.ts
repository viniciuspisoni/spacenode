// Tabela de novas assinaturas aprovada em 2026-10-15. Contratos existentes
// continuam vinculados aos Price IDs originais da Stripe.
//
// Os Stripe price IDs ficam em env vars server-side, não no array
// (mantém o padrão atual do .env.local: STRIPE_PRICE_ID_X_Y, sem
// NEXT_PUBLIC_). getStripePriceId() resolve o ID dinamicamente em
// rotas de servidor.

export type PlanId       = 'free' | 'starter' | 'essence' | 'pro' | 'studio' | 'motion' | 'office'
export type PaidPlanId   = Exclude<PlanId, 'free'>
/**
 * Planos que aceitam NOVAS assinaturas — 'office' virou legado em 2026-08-31,
 * 'starter' virou legado em 2026-09-12 (substituído por 'essence' na vitrine).
 * 'motion' só entra na vitrine com MOTION_PLAN_ENABLED.
 */
export type SellablePlanId = Exclude<PaidPlanId, 'office' | 'starter'>
export type BillingCycle = 'monthly' | 'annual'

/** Ativar após configurar os seis preços novos e validar a recarga mensal anual. */
export const ANNUAL_BILLING_ENABLED = process.env.NEXT_PUBLIC_ANNUAL_BILLING_ENABLED === '1'
export const ANNUAL_DISCOUNT_PERCENT = 25
export const PRICING_VERSION = '202610'

/**
 * Plano Motion, para produção audiovisual (dono, 09/12/2026). Fica fora da
 * vitrine e do checkout até ligar esta flag, o que pede os preços no Stripe
 * e a migration do plano aplicada. Desligar depois NÃO tira nada de quem já
 * assina: renovação, gates e webhook leem o catálogo, não a flag.
 */
export const MOTION_PLAN_ENABLED = process.env.NEXT_PUBLIC_MOTION_PLAN_ENABLED === '1'

/**
 * Nodes grátis do cadastro. Quem concede de fato é o DEFAULT de
 * profiles.credits (última supabase/migrations/*_free_signup_nodes_*.sql);
 * este valor é a referência da copy. tests/free-signup-nodes.test.ts mantém
 * banco, supabase-schema.sql, landing e app dizendo o mesmo número.
 */
export const FREE_SIGNUP_NODES = 80

export interface Plan {
  id: PaidPlanId
  name: string
  /** Preço mensal pago mês a mês. */
  monthlyPrice: number
  /** Preço /mês equivalente quando pago anualmente. */
  annualMonthlyPrice: number
  /** Total cobrado uma vez ao ano. */
  annualTotal: number
  nodes: number
  description: string
  recommended: boolean
  cta: string
  /**
   * Plano legado: fora da vitrine e sem novas assinaturas, mas assinantes
   * existentes mantêm TODOS os benefícios (renovação via webhook, limites,
   * white-label) até cancelar ou trocar. Nada é removido do Stripe.
   */
  legacy?: boolean
  /**
   * Assentos do módulo Equipe (dono + convidados). Ausente = plano sem Equipe
   * (só o dono, sem convite). Decisão 2026-09-22: a partir do Pro.
   */
  seats?: number
}

export const PLANS: Plan[] = [
  {
    id:                 'starter',
    name:               'Starter',
    monthlyPrice:       89,
    annualMonthlyPrice: 75,
    annualTotal:        890,
    nodes:              750,
    description:        'Estudante / freelancer testando',
    recommended:        false,
    cta:                'Começar com Starter',
    legacy:             true, // aposentado 2026-09-12 — substituído pelo Essence na vitrine
  },
  {
    id:                 'essence',
    name:               'Essence',
    monthlyPrice:       149,
    annualMonthlyPrice: 111.75,
    annualTotal:        1341,
    nodes:              800,
    description:        'Autônomo começando a produzir',
    recommended:        false,
    cta:                'Começar com Essence',
  },
  {
    id:                 'pro',
    name:               'Pro',
    monthlyPrice:       299,
    annualMonthlyPrice: 224.25,
    annualTotal:        2691,
    nodes:              1800,
    description:        'Profissional autônomo em produção',
    recommended:        true,
    cta:                'Começar com Pro',
    seats:              2,
  },
  {
    id:                 'studio',
    name:               'Studio',
    monthlyPrice:       499,
    annualMonthlyPrice: 374.25,
    annualTotal:        4491,
    nodes:              4000,
    description:        'Escritório com volume e equipe',
    recommended:        false,
    cta:                'Começar com Studio',
    seats:              5,
  },
  {
    // Produção audiovisual (dono, 09/12/2026). Mesmo preço por node do Studio
    // de propósito: a régua do dono é margem bruta ≥ 70% também no anual, no
    // pior caso (todos os nodes em vídeo ao teto de custo do 3.0), e com 25%
    // de desconto isso pede R$ 0,0932/node no anual — onde o Studio já está.
    // Cumulativo: tudo do Studio. Na vitrine só com MOTION_PLAN_ENABLED.
    id:                 'motion',
    name:               'Motion',
    monthlyPrice:       999,
    annualMonthlyPrice: 749.25,
    annualTotal:        8991,
    nodes:              8000,
    description:        'Produção audiovisual com volume e equipe',
    recommended:        false,
    cta:                'Começar com Motion',
    seats:              5,
  },
  {
    id:                 'office',
    name:               'Office',
    monthlyPrice:       699,
    annualMonthlyPrice: 583,
    annualTotal:        6990,
    nodes:              8000,
    description:        'Escritório consolidado, alto volume',
    recommended:        false,
    cta:                'Começar com Office',
    legacy:             true, // aposentado 2026-08-31 — volume maior virou conversa
  },
]

/** Vitrine: só planos que aceitam novas assinaturas (landing e /app/billing).
 *  O predicate estreita o id — invariante: todo plano legado tem `legacy: true`
 *  (Office e, desde 2026-09-12, Starter). O Motion só com a flag ligada. */
export const SELLABLE_PLANS = PLANS.filter(
  (p): p is Plan & { id: SellablePlanId } => !p.legacy && (p.id !== 'motion' || MOTION_PLAN_ENABLED)
)

export function getPlanById(id: PlanId): Plan | undefined {
  return PLANS.find(p => p.id === id)
}

export function isPaidPlanId(value: unknown): value is PaidPlanId {
  return (
    value === 'starter' || value === 'essence' || value === 'pro' ||
    value === 'studio'  || value === 'motion'  || value === 'office'
  )
}

/**
 * Plano não legado do catálogo, com ou sem a flag do Motion. Para o que já foi
 * vendido: confirmar o pagamento de um checkout aberto e achar o Price ID das
 * renovações. Um Pix pago nunca pode ficar sem nodes porque a flag mudou.
 */
export function isCatalogSellablePlanId(value: unknown): value is SellablePlanId {
  return value === 'essence' || value === 'pro' || value === 'studio' || value === 'motion'
}

/**
 * Aceita novas assinaturas? ('office' e 'starter' são pagos mas legados —
 * só renovam/trocam, não vendem. Quem sai de um plano legado não pode
 * recontratá-lo: ele nunca mais aparece como opção de compra.) O Motion só
 * vende com MOTION_PLAN_ENABLED.
 */
export function isSellablePlanId(value: unknown): value is SellablePlanId {
  return isCatalogSellablePlanId(value) && (value !== 'motion' || MOTION_PLAN_ENABLED)
}

/**
 * Sugere o menor plano VENDÁVEL cujo limite de nodes cobre a necessidade.
 * Nunca sugere legado (Office): acima do maior plano da vitrine a resposta é
 * ele + Nodes extras, ou conversa com o suporte.
 */
export function recommendPlan(nodesNeeded: number): Plan {
  return SELLABLE_PLANS.find(p => p.nodes >= nodesNeeded) ?? SELLABLE_PLANS[SELLABLE_PLANS.length - 1]
}

/**
 * Assentos do módulo Equipe pro plano do dono do workspace (dono + convidados).
 * 1 = sem Equipe (só o dono). Aceita qualquer string de `profiles.plan`.
 */
export function getSeatLimit(planId: string | null | undefined): number {
  return getPlanById(planId as PlanId)?.seats ?? 1
}

/**
 * O módulo Equipe existe para este workspace? Só do Pro em diante (dono,
 * 05/12/2026). Conta o plano do DONO do workspace, porque os membros consomem
 * a bolsa dele. Pro e Studio diferem no número de assentos.
 */
export function hasTeamModule(planId: string | null | undefined): boolean {
  return getSeatLimit(planId) > 1
}

/**
 * Link do cliente com senha e validade escolhida (Pro em diante). Os planos
 * abaixo continuam com o link aberto de 90 dias. Office (legado) mantém, por
 * ser acima do Pro.
 */
export function hasClientLinkControls(planId: string | null | undefined): boolean {
  return planId === 'pro' || planId === 'studio' || planId === 'motion' || planId === 'office'
}

/**
 * White-label: tira o "criado com spacenode" do link do cliente (Pro em
 * diante). Vale na gravação (PUT /api/users/me/identity) e na leitura do link
 * público — quem desce de plano volta a mostrar a atribuição.
 */
export function hasWhiteLabel(planId: string | null | undefined): boolean {
  return planId === 'pro' || planId === 'studio' || planId === 'motion' || planId === 'office'
}

/** Cota mensal de nodes por membro da Equipe (Studio e Motion; Office legado mantém). */
export function hasMemberQuotas(planId: string | null | undefined): boolean {
  return planId === 'studio' || planId === 'motion' || planId === 'office'
}

/**
 * Server-side only. Lê o Stripe price ID a partir das envs no padrão
 * STRIPE_PRICE_ID_{PLAN}_{CYCLE} (ex.: STRIPE_PRICE_ID_OFFICE_ANNUAL).
 */
export function getStripePriceId(planId: PaidPlanId, billing: BillingCycle): string | undefined {
  const key = `STRIPE_PRICE_ID_${planId.toUpperCase()}_${billing.toUpperCase()}`
  // IDs versionados são exclusivos de novas compras. Nunca substituir os IDs
  // originais: eles continuam resolvendo as renovações dos clientes atuais.
  // Catálogo, não a flag: as renovações do Motion seguem achando o preço
  // versionado mesmo se a vitrine dele for desligada.
  return process.env[isCatalogSellablePlanId(planId) ? `${key}_V${PRICING_VERSION}` : key]
}

/**
 * Server-side only. Reverse lookup pra resolver `priceId → {plan, billing}`.
 * Usado pelo webhook em `invoice.paid` pra descobrir qual plano renovou.
 */
export function findPlanByStripePriceId(
  priceId: string
): { plan: Plan; billing: BillingCycle } | undefined {
  for (const plan of PLANS) {
    for (const billing of ['monthly', 'annual'] as const) {
      const originalKey = `STRIPE_PRICE_ID_${plan.id.toUpperCase()}_${billing.toUpperCase()}`
      if (getStripePriceId(plan.id, billing) === priceId || process.env[originalKey] === priceId) {
        return { plan, billing }
      }
    }
  }
  return undefined
}

/** Checkout novo só aceita o valor e a periodicidade anunciados. */
export function matchesPublishedPrice(
  price: { active: boolean; currency: string; unit_amount: number | null; recurring: { interval: string; interval_count: number } | null },
  plan: Plan,
  billing: BillingCycle,
): boolean {
  return price.active && price.currency === 'brl' &&
    price.unit_amount === Math.round((billing === 'annual' ? plan.annualTotal : plan.monthlyPrice) * 100) &&
    price.recurring?.interval === (billing === 'annual' ? 'year' : 'month') &&
    price.recurring.interval_count === 1
}
