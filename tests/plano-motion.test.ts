// Plano Motion (dono, 09/12/2026): R$ 999/mês, 8.000 nodes, anual R$ 8.991.
//
// Trava três coisas:
//   1. a régua do dono — margem bruta ≥ 70% também no anual, no pior caso
//      (todos os nodes em vídeo ao teto de custo do 3.0);
//   2. a flag: sem NEXT_PUBLIC_MOTION_PLAN_ENABLED o Motion não aparece nem
//      vende, mas quem já assina continua com tudo (catálogo, não flag);
//   3. a migration: o banco aceita o plano e paga o prêmio de 1.600 nodes.

import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PLANS,
  SELLABLE_PLANS,
  findPlanByStripePriceId,
  getPlanById,
  getSeatLimit,
  getStripePriceId,
  hasClientLinkControls,
  hasMemberQuotas,
  hasWhiteLabel,
  isCatalogSellablePlanId,
  isPaidPlanId,
  isSellablePlanId,
  matchesPublishedPrice,
} from '@/lib/plans'
import { RENDER3_USD_PER_NODE_CAP } from '@/lib/render3/config'
import { referralReward } from '@/lib/referrals'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

/** Câmbio de trabalho da régua de custo (project_video_pricing). */
const BRL_PER_USD = 5.4

describe('Motion no catálogo', () => {
  it('tem os valores aprovados, com o anual 25% abaixo de doze mensalidades', () => {
    const motion = getPlanById('motion')!
    expect(motion).toMatchObject({ name: 'Motion', monthlyPrice: 999, annualTotal: 8991, annualMonthlyPrice: 749.25, nodes: 8000, seats: 5 })
    expect(motion.legacy).toBeFalsy()
    expect(motion.annualTotal).toBe(motion.monthlyPrice * 12 * 0.75)
    expect(motion.annualMonthlyPrice * 12).toBe(motion.annualTotal)
  })

  it('fecha margem bruta ≥ 70% no anual no pior caso, como todo plano da vitrine', () => {
    const costPerNodeBrl = RENDER3_USD_PER_NODE_CAP * BRL_PER_USD
    for (const plan of PLANS.filter(p => isCatalogSellablePlanId(p.id))) {
      const annualMargin = 1 - costPerNodeBrl / (plan.annualMonthlyPrice / plan.nodes)
      expect(annualMargin, plan.id).toBeGreaterThanOrEqual(0.7)
    }
  })

  it('é tudo do Studio: assentos, cota por membro, link com senha e white-label', () => {
    for (const gate of [hasClientLinkControls, hasWhiteLabel, hasMemberQuotas]) {
      expect(gate('motion')).toBe(true)
    }
    expect(getSeatLimit('motion')).toBe(getSeatLimit('studio'))
    expect(referralReward('motion')).toBe(1600)
  })

  it('o checkout só aceita o preço publicado do Motion', () => {
    const motion = getPlanById('motion')!
    const monthly = { active: true, currency: 'brl', unit_amount: 99900, recurring: { interval: 'month', interval_count: 1 } }
    expect(matchesPublishedPrice(monthly, motion, 'monthly')).toBe(true)
    expect(matchesPublishedPrice({ ...monthly, unit_amount: 89900 }, motion, 'monthly')).toBe(false)
    expect(matchesPublishedPrice({ ...monthly, unit_amount: 899100, recurring: { interval: 'year', interval_count: 1 } }, motion, 'annual')).toBe(true)
  })
})

describe('flag do Motion desligada (padrão)', () => {
  it('fica fora da vitrine e do checkout', () => {
    expect(SELLABLE_PLANS.map(p => p.id)).toEqual(['essence', 'pro', 'studio'])
    expect(isSellablePlanId('motion')).toBe(false)
  })

  it('mas quem já assina segue reconhecido: plano pago, catálogo e Price ID versionado', () => {
    expect(isPaidPlanId('motion')).toBe(true)
    expect(isCatalogSellablePlanId('motion')).toBe(true)
    vi.stubEnv('STRIPE_PRICE_ID_MOTION_MONTHLY_V202610', 'price_motion')
    expect(getStripePriceId('motion', 'monthly')).toBe('price_motion')
    expect(findPlanByStripePriceId('price_motion')?.plan.id).toBe('motion')
  })
})

describe('flag do Motion ligada', () => {
  it('entra no fim da vitrine e a escada continua subindo', async () => {
    vi.stubEnv('NEXT_PUBLIC_MOTION_PLAN_ENABLED', '1')
    vi.resetModules()
    const plans = await import('@/lib/plans')
    expect(plans.SELLABLE_PLANS.map(p => p.id)).toEqual(['essence', 'pro', 'studio', 'motion'])
    expect(plans.isSellablePlanId('motion')).toBe(true)
    expect(plans.recommendPlan(5000).id).toBe('motion')
    for (let i = 1; i < plans.SELLABLE_PLANS.length; i++) {
      expect(plans.SELLABLE_PLANS[i].monthlyPrice).toBeGreaterThan(plans.SELLABLE_PLANS[i - 1].monthlyPrice)
      expect(plans.SELLABLE_PLANS[i].nodes).toBeGreaterThan(plans.SELLABLE_PLANS[i - 1].nodes)
    }
  })
})

describe('migration 20261209120000_plano_motion', () => {
  // Postgres em WASM: passa dos 5 s padrão com a bateria inteira rodando.
  it('aceita o plano e paga 1.600 nodes de indicação, sem mudar os outros prêmios', async () => {
    const db = new PGlite()
    try {
      // O mínimo das tabelas de produção que a migration toca, com os CHECKs
      // de antes dela (conferidos em produção em 09/12/2026).
      await db.exec(`
        create role anon; create role authenticated; create role service_role;
        create table public.profiles (id uuid primary key, plan text not null default 'free',
          constraint profiles_plan_check check (plan in ('free','starter','essence','pro','studio','office')));
        create table public.referrals (referred_user_id uuid primary key, referrer_user_id uuid not null,
          reward_override_nodes integer);
        create table public.lumen_packs (id uuid primary key default gen_random_uuid(), user_id uuid not null,
          pack_size integer not null, nodes_initial integer not null, nodes_remaining integer not null,
          status text not null, expires_at timestamptz, source_type text not null, source_invoice_id text,
          referred_user_id uuid,
          constraint lumen_packs_pack_size_check check (pack_size in (200,400,500,800,1500,4000)),
          unique (source_invoice_id, referred_user_id));
      `)
      const sql = readFileSync('supabase/migrations/20261209120000_plano_motion.sql', 'utf8')
      await db.exec(sql)
      await db.exec(sql) // idempotente: rodar de novo não quebra

      await db.exec(`insert into public.profiles (id, plan) values ('00000000-0000-0000-0000-000000000001', 'motion')`)
      await expect(db.exec(`insert into public.profiles (id, plan) values ('00000000-0000-0000-0000-000000000002', 'cinema')`)).rejects.toThrow()

      const referrer = '00000000-0000-0000-0000-0000000000aa'
      const grant = async (referred: string, plan: string, invoice: string, override: number | null = null) => {
        await db.query('insert into public.referrals values ($1, $2, $3) on conflict do nothing', [referred, referrer, override])
        const { rows } = await db.query<{ r: { applied: boolean; reward: number } }>(
          'select public.grant_referral_nodes($1, $2, $3) as r', [referred, invoice, plan])
        return rows[0].r
      }
      expect(await grant('00000000-0000-0000-0000-0000000000b1', 'motion', 'inv_1')).toEqual({ applied: true, reward: 1600 })
      expect(await grant('00000000-0000-0000-0000-0000000000b2', 'studio', 'inv_2')).toEqual({ applied: true, reward: 800 })
      expect(await grant('00000000-0000-0000-0000-0000000000b3', 'essence', 'inv_3')).toEqual({ applied: true, reward: 200 })
      // Indicação manual de 200 vale também para o Motion.
      expect(await grant('00000000-0000-0000-0000-0000000000b4', 'motion', 'inv_4', 200)).toEqual({ applied: true, reward: 200 })
      expect(await grant('00000000-0000-0000-0000-0000000000b5', 'free', 'inv_5')).toMatchObject({ applied: false })

      const { rows } = await db.query<{ pack_size: number }>('select pack_size from public.lumen_packs order by pack_size')
      expect(rows.map(r => r.pack_size)).toEqual([200, 200, 800, 1600])
    } finally {
      await db.close()
    }
  }, 60_000)
})
