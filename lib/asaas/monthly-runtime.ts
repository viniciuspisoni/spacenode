// As dependências reais do mensal do Asaas (lib/asaas/monthly.ts): a API do
// Asaas, o e-mail do cliente para os rascunhos da régua e o funil. O webhook,
// o cron e a página da assinatura montam o mensal daqui; os testes passam
// as suas no lugar.

import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { trackServerEvent } from '@/lib/analytics/server'
import { attributionFromStripeMetadata } from '@/lib/analytics/stripe-metadata'
import { recordAcquisitionEvent } from '@/lib/marketing/ads/service'
import { deleteSubscription, getSubscription, listSubscriptionPayments } from './client'
import type { MonthlyDeps } from './monthly'

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? 'https://spacenode.app').replace(/\/+$/, '')
}

/** Tudo menos o banco e o relógio (o webhook da Fase 1 passa os dois). */
export function monthlyRuntime(db: SupabaseClient): Omit<MonthlyDeps, 'db' | 'now'> {
  return {
    getSubscription,
    deleteSubscription,
    listSubscriptionPayments: (id) => listSubscriptionPayments(id),
    appUrl: appUrl(),

    getUserContact: async (userId) => {
      try {
        const { data } = await db.auth.admin.getUserById(userId)
        const meta = (data?.user?.user_metadata ?? {}) as Record<string, unknown>
        const name = [meta.full_name, meta.name].find((v): v is string => typeof v === 'string' && v.trim() !== '')
        return { email: data?.user?.email ?? null, name: name?.trim() ?? null }
      } catch (err) {
        console.error('[asaas mensal] contato do cliente indisponível:', err instanceof Error ? err.message : err)
        return { email: null, name: null }
      }
    },

    onMonthlyStarted: async (info) => {
      const attr = attributionFromStripeMetadata(info.attribution)
      await trackServerEvent(db, {
        event:       'subscription_started',
        userId:      info.userId,
        anonymousId: attr.anonymousId,
        attribution: attr.attribution,
        consent:     attr.consent,
        fbc:         attr.fbc,
        fbp:         attr.fbp,
        planId:      info.planId,
        valueCents:  info.valueCents,
        dedupeKey:   `subscription:asaas:${info.subscriptionId}`,
        props: {
          provider:      'asaas',
          billing_cycle: 'monthly',
          activated_via: 'asaas_webhook',
        },
      })
    },

    onMonthlyRenewed: async (info) => {
      await recordAcquisitionEvent(db, {
        user_id:     info.userId,
        event_type:  'subscription_renewed',
        plan_id:     info.planId,
        value_cents: info.valueCents,
        metadata:    { provider: 'asaas', asaas_payment_id: info.paymentId, asaas_subscription_id: info.subscriptionId },
      })
    },

    onMonthlyEnded: async (info) => {
      await recordAcquisitionEvent(db, {
        user_id:    info.userId,
        event_type: 'subscription_canceled',
        plan_id:    info.planId,
        metadata:   {
          provider:              'asaas',
          asaas_subscription_id: info.subscriptionId,
          reason:                info.reason,
          nodes_expire_at:       info.nodesExpireAt,
        },
      })
    },
  }
}

/** O mensal completo, para o cron e a página da assinatura. */
export function monthlyDeps(db: SupabaseClient): MonthlyDeps {
  return { db, ...monthlyRuntime(db) }
}
