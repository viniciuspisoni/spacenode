// Parcerias 3.0 — regras puras da tela de indicações (sem rede e sem banco):
//   • o prêmio é o da RPC grant_referral_nodes, inclusive o valor fixo de 200;
//   • "Assinando" exige assinatura de verdade, não só plano pago;
//   • a validade dos prêmios ('infinity' = não vence) e o resumo do saldo;
//   • o link e a mensagem de compartilhar;
//   • quem vê a faixa de Parcerias no Dashboard.

import { describe, expect, it } from 'vitest'
import {
  displayUrl, isSubscribed, ladderSentence, maskedEmail, parseExpiry, planName, referralLadder, referralReward,
  referralStatus, referralUrl, rewardState, shareMessage, showReferralBand, summarizeRewards, whatsappHref,
  type RewardPack,
} from '@/lib/referrals/view'
import { referralReward as fromIndex } from '@/lib/referrals'

const NOW = new Date('2026-12-07T15:00:00Z')
const UID = '11111111-2222-4333-8444-555555555555'

describe('prêmio por pagamento', () => {
  it('segue a tabela da RPC', () => {
    expect(referralReward('essence')).toBe(200)
    expect(referralReward('pro')).toBe(400)
    expect(referralReward('studio')).toBe(800)
    for (const plan of ['free', 'starter', 'office', '', null, undefined, 'qualquer']) {
      expect(referralReward(plan)).toBe(0)
    }
  })

  it('valor fixo de 200 vale em todo plano pago, inclusive os antigos', () => {
    for (const plan of ['starter', 'essence', 'pro', 'studio', 'office']) {
      expect(referralReward(plan, 200)).toBe(200)
    }
    expect(referralReward('free', 200)).toBe(0)
    expect(referralReward(null, 200)).toBe(0)
  })

  it('outro valor no override é ignorado, como na RPC', () => {
    expect(referralReward('pro', 300)).toBe(400)
    expect(referralReward('pro', null)).toBe(400)
  })

  it('o índice reexporta a mesma regra', () => {
    expect(fromIndex('studio')).toBe(800)
    expect(fromIndex('office', 200)).toBe(200)
  })
})

describe('situação da indicação', () => {
  it('assinatura do Stripe gravada com plano pago, ou anual do Asaas', () => {
    expect(isSubscribed({ plan: 'pro', stripe_subscription_id: 'sub_123' }, false)).toBe(true)
    expect(isSubscribed({ plan: 'free', stripe_subscription_id: null }, true)).toBe(true)
    expect(isSubscribed(undefined, true)).toBe(true)
  })

  it('plano pago sem assinatura (cortesia) não conta como assinando', () => {
    expect(isSubscribed({ plan: 'studio', stripe_subscription_id: null }, false)).toBe(false)
    expect(isSubscribed({ plan: 'pro', stripe_subscription_id: '' }, false)).toBe(false)
    expect(isSubscribed({ plan: 'free', stripe_subscription_id: 'sub_123' }, false)).toBe(false)
    expect(isSubscribed(undefined, false)).toBe(false)
  })

  it('quatro situações', () => {
    expect(referralStatus({ reward: 400, subscribed: true, payments: 0 })).toBe('paying')
    expect(referralStatus({ reward: 0, subscribed: true, payments: 0 })).toBe('no_reward')
    expect(referralStatus({ reward: 400, subscribed: false, payments: 3 })).toBe('ended')
    expect(referralStatus({ reward: 400, subscribed: false, payments: 0 })).toBe('waiting')
  })
})

describe('e-mail mascarado', () => {
  it('mostra a inicial e o domínio', () => {
    expect(maskedEmail('ana.souza@gmail.com')).toBe('a***@gmail.com')
    expect(maskedEmail('x@escritorio.arq.br')).toBe('x***@escritorio.arq.br')
  })

  it('cai no genérico quando não há e-mail válido', () => {
    for (const value of [null, undefined, '', 'sem-arroba', '@dominio.com', 'nome@']) {
      expect(maskedEmail(value)).toBe('Conta indicada')
    }
  })
})

describe('prêmios recebidos', () => {
  const pack = (over: Partial<RewardPack>): RewardPack => ({
    referredUserId: UID, nodes: 400, remaining: 400, status: 'active',
    receivedAt: '2026-11-07T12:00:00Z', expiresAt: null, ...over,
  })

  it("'infinity' do banco vira sem vencimento", () => {
    expect(parseExpiry('infinity')).toBeNull()
    expect(parseExpiry(null)).toBeNull()
    expect(parseExpiry('2027-12-07T15:00:00+00:00')).toBe('2027-12-07T15:00:00.000Z')
  })

  it('disponível, usado ou vencido', () => {
    expect(rewardState(pack({}), NOW)).toBe('available')
    expect(rewardState(pack({ remaining: 0 }), NOW)).toBe('used')
    expect(rewardState(pack({ status: 'depleted', remaining: 0 }), NOW)).toBe('used')
    expect(rewardState(pack({ expiresAt: '2026-12-01T00:00:00.000Z' }), NOW)).toBe('expired')
    expect(rewardState(pack({ expiresAt: '2027-12-07T15:00:00.000Z' }), NOW)).toBe('available')
  })

  it('resumo: total recebido, o que sobra e o primeiro vencimento', () => {
    const summary = summarizeRewards([
      pack({ nodes: 800, remaining: 300, expiresAt: '2027-12-07T15:00:00.000Z' }),
      pack({ nodes: 400, remaining: 400, expiresAt: '2027-06-01T15:00:00.000Z' }),
      pack({ nodes: 200, remaining: 200 }),
      pack({ nodes: 200, remaining: 0, status: 'depleted' }),
      pack({ nodes: 400, remaining: 400, expiresAt: '2026-12-01T00:00:00.000Z' }),
    ], NOW)
    expect(summary).toEqual({ earned: 2000, available: 900, nextExpiry: '2027-06-01T15:00:00.000Z' })
  })

  it('sem prêmios', () => {
    expect(summarizeRewards([], NOW)).toEqual({ earned: 0, available: 0, nextExpiry: null })
  })
})

describe('link e compartilhar', () => {
  it('usa a URL do app, sem barra sobrando, e cai no domínio público', () => {
    expect(referralUrl('https://spacenode.app/', UID)).toBe(`https://spacenode.app/r/${UID}`)
    expect(referralUrl(' https://spacenode.app ', UID)).toBe(`https://spacenode.app/r/${UID}`)
    expect(referralUrl(undefined, UID)).toBe(`https://spacenode.app/r/${UID}`)
    expect(referralUrl('', UID)).toBe(`https://spacenode.app/r/${UID}`)
  })

  it('mostra o link sem o protocolo', () => {
    expect(displayUrl(`https://spacenode.app/r/${UID}`)).toBe(`spacenode.app/r/${UID}`)
  })

  it('WhatsApp leva a mensagem com o link inteiro', () => {
    const url = `https://spacenode.app/r/${UID}`
    expect(shareMessage(url)).toContain(url)
    const href = whatsappHref(url)
    expect(href.startsWith('https://wa.me/?text=')).toBe(true)
    expect(decodeURIComponent(href.split('text=')[1])).toBe(shareMessage(url))
  })

  it('nome do plano só para planos pagos', () => {
    expect(planName('pro')).toBe('Pro')
    expect(planName('office')).toBe('Office')
    expect(planName('free')).toBeNull()
    expect(planName(null)).toBeNull()
  })
})

describe('faixa de Parcerias no Dashboard', () => {
  it('aparece para quem já tem imagem pronta e usa a própria conta', () => {
    expect(showReferralBand({ hasResult: true, ownAccount: true, snoozed: false })).toBe(true)
  })

  it('some sem imagem pronta, para membro de escritório e depois do "Agora não"', () => {
    expect(showReferralBand({ hasResult: false, ownAccount: true, snoozed: false })).toBe(false)
    expect(showReferralBand({ hasResult: true, ownAccount: false, snoozed: false })).toBe(false)
    expect(showReferralBand({ hasResult: true, ownAccount: true, snoozed: true })).toBe(false)
  })

  it('a tabela e a frase saem dos mesmos valores da RPC', () => {
    expect(referralLadder()).toEqual([
      { name: 'Essence', nodes: 200 }, { name: 'Pro', nodes: 400 }, { name: 'Studio', nodes: 800 },
    ])
    expect(ladderSentence()).toBe('200 no Essence, 400 no Pro e 800 no Studio')
  })
})
