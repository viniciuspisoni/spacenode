// Tela de planos com o Asaas ligado (NEXT_PUBLIC_ASAAS_CHECKOUT_ENABLED=1):
// anual à venda mesmo com o anual do Stripe pausado, packs no Pix ou cartão,
// e o contrato anual do Asaas no lugar do botão do portal.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: () => {}, push: () => {} }) }))
vi.mock('@/lib/analytics/client', () => ({ track: () => {} }))

async function render(flag: '1' | '', props: Record<string, unknown> = {}) {
  vi.resetModules()
  vi.stubEnv('NEXT_PUBLIC_ASAAS_CHECKOUT_ENABLED', flag)
  vi.stubEnv('NEXT_PUBLIC_ANNUAL_BILLING_ENABLED', '')
  const { BillingClient } = await import('@/app/app/billing/BillingClient')
  return renderToStaticMarkup(createElement(BillingClient, {
    plan: 'essence',
    balance: { plan: 100, extra: 0, total: 100 },
    extras: [],
    ...props,
  }))
}

afterEach(() => vi.unstubAllEnvs())

describe('tela de planos com o Asaas', () => {
  it('desligado: nada muda (sem anual, só Stripe)', async () => {
    const html = await render('')
    expect(html).not.toContain('Anual')
    expect(html).not.toContain('Pix ou cartão')
    expect(html).toContain('Cobranças seguras pelo Stripe.')
  })

  it('ligado: anual à venda e packs no Pix ou cartão', async () => {
    const html = await render('1')
    expect(html).toContain('Anual · 25% de desconto')
    expect(html).toContain('Pix ou cartão')
    expect(html).toContain('Anual e nodes extras no Pix ou no cartão, pelo Asaas.')
  })

  it('anual do Asaas: mostra até quando vale, sem o portal do Stripe', async () => {
    const html = await render('1', {
      currentContract: { amount: 1341, billing: 'annual', grandfathered: false, provider: 'asaas', endsAt: '2027-12-03T15:00:00.000Z', installments: 12 },
    })
    expect(html).toContain('Anual pago até 03/12/2027')
    expect(html).toContain('12x no cartão')
    expect(html).not.toContain('Gerenciar assinatura')
  })
})
