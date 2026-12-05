// Telas da Fase 2 (mensal pelo Asaas): a tela de planos com a flag nova
// (NEXT_PUBLIC_ASAAS_MONTHLY_ENABLED) e a página da assinatura.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: () => {}, push: () => {}, refresh: () => {} }) }))
vi.mock('@/lib/analytics/client', () => ({ track: () => {} }))

async function billing(env: { checkout?: string; monthly?: string }, props: Record<string, unknown> = {}) {
  vi.resetModules()
  vi.stubEnv('NEXT_PUBLIC_ASAAS_CHECKOUT_ENABLED', env.checkout ?? '')
  vi.stubEnv('NEXT_PUBLIC_ASAAS_MONTHLY_ENABLED', env.monthly ?? '')
  vi.stubEnv('NEXT_PUBLIC_ANNUAL_BILLING_ENABLED', '')
  const { BillingClient } = await import('@/app/app/billing/BillingClient')
  return renderToStaticMarkup(createElement(BillingClient, {
    plan: 'pro',
    balance: { plan: 100, extra: 0, total: 100 },
    extras: [],
    ...props,
  }))
}

async function page(props: Record<string, unknown>) {
  const { SubscriptionClient } = await import('@/app/app/billing/assinatura/SubscriptionClient')
  return renderToStaticMarkup(createElement(SubscriptionClient, { charges: [], returned: false, subscription: null, ...props }))
}

const SUB = {
  id: 'sub_1', status: 'active', planId: 'pro', valueCents: 29900, startedAt: '2026-12-08T03:00:00.000Z',
  currentPeriodEnd: '2027-01-08T03:00:00.000Z', nextDueDate: '2026-12-08', pastDueSince: null, pastDueDeadline: null,
  pastDueInvoiceUrl: null, cardLast4: '4242', cardBrand: 'VISA',
}

afterEach(() => vi.unstubAllEnvs())

describe('tela de planos com o mensal do Asaas', () => {
  it('flag do mensal desligada: rodapé da Fase 1', async () => {
    const html = await billing({ checkout: '1' })
    expect(html).toContain('Mensal no cartão, pelo Stripe')
  })

  it('flag do mensal sem a da Fase 1: nada muda', async () => {
    const html = await billing({ monthly: '1' })
    expect(html).toContain('Cobranças seguras pelo Stripe.')
  })

  it('as duas ligadas: cobrança pelo Asaas', async () => {
    const html = await billing({ checkout: '1', monthly: '1' })
    expect(html).toContain('Cobranças seguras pelo Asaas.')
    expect(html).not.toContain('pelo Stripe')
  })

  it('assinante do mensal do Asaas: "Gerenciar assinatura" vai para a página nova, não para o portal', async () => {
    const html = await billing({ checkout: '1', monthly: '1' }, {
      currentContract: { amount: 299, billing: 'monthly', grandfathered: false, provider: 'asaas' },
    })
    expect(html).toContain('Gerenciar assinatura')
    expect(html).not.toContain('Anual pago até')
  })
})

describe('página da assinatura', () => {
  it('ativa: plano, valor, renovação, cartão e as ações', async () => {
    const html = await page({ subscription: SUB })
    expect(html).toContain('Pro · R$')
    expect(html).toContain('Ativa · renova em 08/01/2027')
    expect(html).toContain('Visa •••• 4242')
    expect(html).toContain('Trocar o cartão')
    expect(html).toContain('Trocar de plano')
    expect(html).toContain('Cancelar a renovação')
    expect(html).not.toContain('4242 4242')
  })

  it('cancelada: vale até o fim e oferece reativar', async () => {
    const html = await page({ subscription: { ...SUB, status: 'canceling' } })
    expect(html).toContain('Renovação cancelada · o plano vale até 08/01/2027')
    expect(html).toContain('Reativar a assinatura')
    expect(html).not.toContain('Cancelar a renovação')
  })

  it('em atraso: prazo, link para pagar e outro cartão', async () => {
    const html = await page({ subscription: {
      ...SUB, status: 'past_due', pastDueSince: '2027-01-08T03:00:00.000Z', pastDueDeadline: '2027-01-15T03:00:00.000Z',
      pastDueInvoiceUrl: 'https://www.asaas.com/i/pay_2',
    } })
    expect(html).toContain('15/01/2027')
    expect(html).toContain('Pagar a cobrança')
    expect(html).toContain('https://www.asaas.com/i/pay_2')
    expect(html).toContain('Usar outro cartão')
  })

  it('cobranças: recibo da paga, link da que está em aberto', async () => {
    const html = await page({ subscription: SUB, charges: [
      { id: 'p2', dueDate: '2027-01-08', value: 299, status: 'Em atraso', overdue: true, invoiceUrl: 'https://www.asaas.com/i/p2', receiptUrl: null },
      { id: 'p1', dueDate: '2026-12-08', value: 299, status: 'Paga', overdue: false, invoiceUrl: 'https://www.asaas.com/i/p1', receiptUrl: 'https://www.asaas.com/comprovantes/p1' },
    ] })
    expect(html).toContain('08/01/2027')
    expect(html).toContain('Recibo')
    expect(html).toContain('https://www.asaas.com/comprovantes/p1')
    expect(html).toContain('>Pagar<')
  })

  it('API fora do ar: avisa sem quebrar', async () => {
    const html = await page({ subscription: SUB, charges: null })
    expect(html).toContain('Não foi possível carregar as cobranças agora')
  })

  it('sem assinatura', async () => {
    const html = await page({ subscription: null })
    expect(html).toContain('Você não tem uma assinatura mensal ativa')
  })
})
