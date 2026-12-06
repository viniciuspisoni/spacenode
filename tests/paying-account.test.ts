// "Pagante" = assinatura do Stripe ou contrato ativo do Asaas na conta que paga
// os nodes. Plano pago sem assinatura (cortesia, parceria, dono) não conta.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const mock = vi.hoisted(() => ({ payer: vi.fn() }))
vi.mock('@/lib/workspaces/context', () => ({ getPayerId: mock.payer }))

import { isPayingAccount } from '@/lib/billing/paying'

interface Profile { plan: string; stripe_subscription_id: string | null }
interface Contract { user_id: string; status: string; ends_at: string }

const NOW = new Date('2026-12-06T12:00:00Z')

function fakeAdmin(profiles: Record<string, Profile>, contracts: Contract[] | 'missing' = []): SupabaseClient {
  return {
    from(table: string) {
      const filters: Record<string, unknown> = {}
      let after = ''
      const query = {
        select: () => query,
        eq: (col: string, val: unknown) => { filters[col] = val; return query },
        gt: (_col: string, val: string) => { after = val; return query },
        maybeSingle: async () => ({ data: table === 'profiles' ? profiles[String(filters.id)] ?? null : null, error: null }),
        limit: async () => {
          if (contracts === 'missing') return { data: null, error: { message: 'relation "asaas_contracts" does not exist' } }
          const rows = contracts.filter(c => c.user_id === filters.user_id && c.status === filters.status && c.ends_at > after)
          return { data: rows.map((_, i) => ({ id: i })), error: null }
        },
      }
      return query
    },
  } as unknown as SupabaseClient
}

afterEach(() => vi.clearAllMocks())

describe('isPayingAccount', () => {
  it('assinatura do Stripe com plano pago conta', async () => {
    mock.payer.mockResolvedValue('u1')
    const admin = fakeAdmin({ u1: { plan: 'pro', stripe_subscription_id: 'sub_123' } })
    expect(await isPayingAccount(admin, 'u1', NOW)).toBe(true)
  })

  it('plano pago sem assinatura (cortesia) não conta', async () => {
    mock.payer.mockResolvedValue('u1')
    const admin = fakeAdmin({ u1: { plan: 'studio', stripe_subscription_id: null } })
    expect(await isPayingAccount(admin, 'u1', NOW)).toBe(false)
  })

  it('id de assinatura com plano free (linha inconsistente) não conta', async () => {
    mock.payer.mockResolvedValue('u1')
    const admin = fakeAdmin({ u1: { plan: 'free', stripe_subscription_id: 'sub_velho' } })
    expect(await isPayingAccount(admin, 'u1', NOW)).toBe(false)
  })

  it('contrato ativo do Asaas conta; vencido ou estornado não', async () => {
    mock.payer.mockResolvedValue('u1')
    const profiles = { u1: { plan: 'free', stripe_subscription_id: null } }
    expect(await isPayingAccount(fakeAdmin(profiles, [{ user_id: 'u1', status: 'active', ends_at: '2027-01-05T00:00:00Z' }]), 'u1', NOW)).toBe(true)
    expect(await isPayingAccount(fakeAdmin(profiles, [{ user_id: 'u1', status: 'active', ends_at: '2026-12-01T00:00:00Z' }]), 'u1', NOW)).toBe(false)
    expect(await isPayingAccount(fakeAdmin(profiles, [{ user_id: 'u1', status: 'refunded', ends_at: '2027-01-05T00:00:00Z' }]), 'u1', NOW)).toBe(false)
  })

  it('sem a tabela do Asaas, vale só o Stripe', async () => {
    mock.payer.mockResolvedValue('u1')
    expect(await isPayingAccount(fakeAdmin({ u1: { plan: 'pro', stripe_subscription_id: 'sub_1' } }, 'missing'), 'u1', NOW)).toBe(true)
    expect(await isPayingAccount(fakeAdmin({ u1: { plan: 'free', stripe_subscription_id: null } }, 'missing'), 'u1', NOW)).toBe(false)
  })

  it('membro de escritório conta pela assinatura do dono', async () => {
    mock.payer.mockResolvedValue('dono')
    const admin = fakeAdmin({
      membro: { plan: 'free', stripe_subscription_id: null },
      dono: { plan: 'studio', stripe_subscription_id: 'sub_escritorio' },
    })
    expect(await isPayingAccount(admin, 'membro', NOW)).toBe(true)
  })

  it('sem workspace ativo, olha a própria conta', async () => {
    mock.payer.mockResolvedValue(null)
    expect(await isPayingAccount(fakeAdmin({ u1: { plan: 'pro', stripe_subscription_id: 'sub_1' } }), 'u1', NOW)).toBe(true)
  })

  it('erro ao resolver quem paga = não pagante', async () => {
    mock.payer.mockRejectedValue(new Error('db fora'))
    expect(await isPayingAccount(fakeAdmin({ u1: { plan: 'pro', stripe_subscription_id: 'sub_1' } }), 'u1', NOW)).toBe(false)
  })
})
