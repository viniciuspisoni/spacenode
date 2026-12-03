// O que a SpaceNode vende pelo Asaas e como o checkout hospedado é montado.
// Sem rede e sem banco: a rota (app/api/asaas/checkout) e os testes usam.
//
// Um checkout só, com Pix e cartão juntos: o cliente escolhe na página do
// Asaas. O Pix sai sempre à vista (o Asaas exige DETACHED); o anual aceita
// também o cartão em até 12x sem juros (INSTALLMENT). Testado no sandbox em
// 03/12/2026: a combinação PIX + CREDIT_CARD com DETACHED + INSTALLMENT é
// aceita, o endereço do cliente é obrigatório e o callback precisa de URL
// pública (localhost é recusado).

import { getPlanById, isSellablePlanId, type Plan } from '@/lib/plans'
import { getExtraPackById, isExtraPackSize, type ExtraNodePack } from '@/lib/extra-nodes'

/** Parcelas máximas do anual no cartão, sem juros. */
export const ASAAS_MAX_INSTALLMENTS = 12

/** Validade da página de pagamento. O Pix gerado nela segue o mesmo prazo. */
export const ASAAS_CHECKOUT_MINUTES = 60

/** Destino dos callbacks quando o app roda em http (dev local): o Asaas só
 *  aceita URL pública. O pagamento é o mesmo; muda só a página de volta. */
const PUBLIC_FALLBACK_URL = 'https://spacenode.app'

// Fase 2: o mensal é uma assinatura no cartão, pelo checkout recorrente
// (chargeTypes RECURRENT). O Asaas só aceita CREDIT_CARD nele; o Pix
// Automático não passa pela página hospedada.
export type AsaasProduct =
  | { type: 'plan';  plan: Plan; billing: 'annual' | 'monthly' }
  | { type: 'extra'; pack: ExtraNodePack }

export type AsaasProductError =
  | 'type'
  | 'plan'
  | 'cycle'
  | 'pack'

/**
 * Lê o corpo do POST e devolve o produto vendável: o ANUAL dos planos da
 * vitrine, os três packs de nodes extras e, com a Fase 2 ligada
 * (`monthly: true`), o MENSAL. Com ela desligada, o mensal continua no Stripe.
 */
export function resolveAsaasProduct(
  body: unknown,
  opts: { monthly?: boolean } = {},
): { product: AsaasProduct } | { error: AsaasProductError } {
  const b = (body ?? {}) as { type?: unknown; id?: unknown; billing?: unknown }
  if (b.type === 'plan') {
    if (!isSellablePlanId(b.id)) return { error: 'plan' }
    if (b.billing === 'monthly' && opts.monthly) {
      return { product: { type: 'plan', plan: getPlanById(b.id)!, billing: 'monthly' } }
    }
    if (b.billing !== 'annual') return { error: 'cycle' }
    return { product: { type: 'plan', plan: getPlanById(b.id)!, billing: 'annual' } }
  }
  if (b.type === 'extra') {
    if (!isExtraPackSize(b.id)) return { error: 'pack' }
    return { product: { type: 'extra', pack: getExtraPackById(b.id)! } }
  }
  return { error: 'type' }
}

/** Valor cobrado, em centavos. O anual é o total do ano; o mensal, um mês. */
export function productValueCents(product: AsaasProduct): number {
  const reais = product.type === 'extra'
    ? product.pack.price
    : product.billing === 'monthly' ? product.plan.monthlyPrice : product.plan.annualTotal
  return Math.round(reais * 100)
}

export function productMaxInstallments(product: AsaasProduct): number {
  return product.type === 'plan' && product.billing === 'annual' ? ASAAS_MAX_INSTALLMENTS : 1
}

export function productItem(product: AsaasProduct): { name: string; description: string } {
  if (product.type === 'plan' && product.billing === 'monthly') {
    const nodes = product.plan.nodes.toLocaleString('pt-BR')
    return {
      name:        `SpaceNode ${product.plan.name} mensal`,
      description: `Plano ${product.plan.name} com ${nodes} nodes por mês, renovado todo mês no cartão. Cancele quando quiser.`,
    }
  }
  if (product.type === 'plan') {
    const nodes = product.plan.nodes.toLocaleString('pt-BR')
    return {
      name:        `SpaceNode ${product.plan.name} anual`,
      description: `Plano ${product.plan.name} por 12 meses, com ${nodes} nodes por mês.`,
    }
  }
  return {
    name:        `${product.pack.nodes.toLocaleString('pt-BR')} nodes extras`,
    description: 'Nodes extras da SpaceNode, sem validade.',
  }
}

export function callbackBaseUrl(appUrl: string | undefined | null): string {
  const base = (appUrl ?? '').trim().replace(/\/+$/, '')
  return base.startsWith('https://') ? base : PUBLIC_FALLBACK_URL
}

export interface AsaasCheckoutBody {
  billingTypes:      ('PIX' | 'CREDIT_CARD')[]
  chargeTypes:       ('DETACHED' | 'INSTALLMENT' | 'RECURRENT')[]
  installment?:      { maxInstallmentCount: number }
  /** Só no mensal: a recorrência. A 1ª cobrança vence em `nextDueDate`; no
   *  dia de hoje, o cartão é cobrado na hora. */
  subscription?:     { cycle: 'MONTHLY'; nextDueDate: string }
  minutesToExpire:   number
  externalReference: string
  customer?:         string
  callback:          { successUrl: string; cancelUrl: string; expiredUrl: string }
  items:             { name: string; description: string; quantity: 1; value: number; imageBase64: string }[]
}

export function buildCheckoutBody(
  product: AsaasProduct,
  opts: {
    userId:      string
    appUrl:      string | undefined | null
    imageBase64: string
    customerId?: string | null
    /** Mensal: vencimento da 1ª cobrança (AAAA-MM-DD, em Brasília). */
    nextDueDate?: string
    /** Página de volta, dentro do app. Padrão: a tela de planos. */
    returnPath?: string
  },
): AsaasCheckoutBody {
  const base = `${callbackBaseUrl(opts.appUrl)}${opts.returnPath ?? '/app/billing'}`
  const item = productItem(product)
  const callback = {
    successUrl: `${base}?asaas=ok`,
    cancelUrl:  `${base}?asaas=cancel`,
    expiredUrl: `${base}?asaas=expired`,
  }
  const items: AsaasCheckoutBody['items'] = [{
    name:        item.name,
    description: item.description,
    quantity:    1,
    value:       productValueCents(product) / 100,
    imageBase64: opts.imageBase64,
  }]

  if (product.type === 'plan' && product.billing === 'monthly') {
    if (!opts.nextDueDate || !/^\d{4}-\d{2}-\d{2}$/.test(opts.nextDueDate)) {
      throw new Error('[asaas] mensal sem nextDueDate (AAAA-MM-DD)')
    }
    return {
      billingTypes:      ['CREDIT_CARD'],
      chargeTypes:       ['RECURRENT'],
      subscription:      { cycle: 'MONTHLY', nextDueDate: opts.nextDueDate },
      minutesToExpire:   ASAAS_CHECKOUT_MINUTES,
      externalReference: `user:${opts.userId}`,
      ...(opts.customerId ? { customer: opts.customerId } : {}),
      callback,
      items,
    }
  }

  const installments = productMaxInstallments(product)
  return {
    billingTypes:      ['PIX', 'CREDIT_CARD'],
    chargeTypes:       installments > 1 ? ['DETACHED', 'INSTALLMENT'] : ['DETACHED'],
    ...(installments > 1 ? { installment: { maxInstallmentCount: installments } } : {}),
    minutesToExpire:   ASAAS_CHECKOUT_MINUTES,
    // Só para quem olha o painel do Asaas achar o usuário. A ligação de
    // verdade é a tabela asaas_checkouts, pelo id do checkout.
    externalReference: `user:${opts.userId}`,
    ...(opts.customerId ? { customer: opts.customerId } : {}),
    callback,
    items,
  }
}
