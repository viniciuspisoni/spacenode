// Reentrega LOCAL de avisos do SANDBOX do Asaas na rota real do webhook
// (app/api/asaas/webhook). É o teste do mensal com o dono, como na Fase 1: o
// preview da Vercel fica atrás do login e o Asaas não chega nele, então o
// aviso é montado aqui e entregue à rota, que relê a cobrança na API do
// sandbox e grava no banco do .env.local.
//
// PULA SOZINHO: só roda com ASAAS_REPLAY=1. Recusa ASAAS_ENV=production e
// chave de produção. Não imprime chave nenhuma.
//
// Roteiro completo em docs/ASAAS-MIGRACAO.md ("Fase 2: teste no sandbox").
// Em resumo, no PowerShell, na pasta desta branch:
//
//   $env:ASAAS_REPLAY='1'
//   $env:ASAAS_REPLAY_ENV_DIR='C:/Users/Pisoni/spacenode'   # onde está o .env.local
//   $env:ASAAS_REPLAY_EVENTS='SUBSCRIPTION_CREATED:sub_xxx,PAYMENT_CONFIRMED:pay_xxx'
//   npx vitest run tests/asaas-monthly-replay.test.ts
//
// Opcional: $env:ASAAS_REPLAY_CRON_AT='2027-01-15T04:00:00Z' roda o cron do
// mensal (fim do período, régua, conferência) com esse "agora".
//
// ATENÇÃO: grava no banco apontado pelo .env.local. A migration
// 20261204120000_asaas_monthly.sql precisa estar aplicada nele.

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const RUN = process.env.ASAAS_REPLAY === '1'

/** Lê o .env.local sem sobrescrever o que já está no ambiente. (O loader do
 *  Next pula o .env.local quando NODE_ENV=test, que é o caso no vitest.) */
function loadEnvLocal(dir: string) {
  let text = ''
  try { text = readFileSync(path.join(dir, '.env.local'), 'utf8') } catch { return }
  for (const raw of text.split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(raw.trim())
    if (!m || process.env[m[1]] !== undefined) continue
    process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
  }
}

function parseEvents(raw: string | undefined): { event: string; id: string }[] {
  return (raw ?? '').split(',').map(s => s.trim()).filter(Boolean).map((pair) => {
    const [event, id] = pair.split(':').map(s => s.trim())
    if (!event || !id) throw new Error(`ASAAS_REPLAY_EVENTS: "${pair}" não é EVENTO:id`)
    return { event, id }
  })
}

describe.skipIf(!RUN)('reentrega no sandbox (ASAAS_REPLAY=1)', () => {
  it('entrega os avisos na rota real e mostra o estado da assinatura', async () => {
    loadEnvLocal(process.env.ASAAS_REPLAY_ENV_DIR || process.cwd())

    // Trava: só sandbox.
    if (process.env.ASAAS_ENV === 'production') throw new Error('Recusado: ASAAS_ENV=production. A reentrega é só no sandbox.')
    process.env.ASAAS_ENV = 'sandbox'
    const key = process.env.ASAAS_API_KEY || process.env.ASAAS_SANDBOX_API_KEY || ''
    if (!key) throw new Error('Falta ASAAS_SANDBOX_API_KEY (ou ASAAS_API_KEY do sandbox) no .env.local.')
    if (key.includes('_prod_')) throw new Error('Recusado: a chave é de PRODUÇÃO.')
    // Token só deste processo: a rota confere o header contra ele.
    process.env.ASAAS_WEBHOOK_TOKEN ||= `replay-local-${Date.now()}`

    const { NextRequest } = await import('next/server')
    const { POST } = await import('@/app/api/asaas/webhook/route')
    const { createAdminClient } = await import('@/lib/supabase/admin')
    const { getPayment } = await import('@/lib/asaas/client')
    const db = createAdminClient()

    const events = parseEvents(process.env.ASAAS_REPLAY_EVENTS)
    for (const { event, id } of events) {
      const ref = id.startsWith('sub_') ? { subscription: { id } } : { payment: { id } }
      const body = { id: `evt_replay_${event}_${id}_${Date.now()}`, event, ...ref }
      const res = await POST(new NextRequest('http://localhost/api/asaas/webhook', {
        method:  'POST',
        headers: { 'content-type': 'application/json', 'asaas-access-token': process.env.ASAAS_WEBHOOK_TOKEN! },
        body:    JSON.stringify(body),
      }))
      const out = await res.json()
      console.log(`[replay] ${event} ${id} → HTTP ${res.status}`, out)
      expect(res.status).toBe(200)

      const subId = id.startsWith('sub_') ? id : (await getPayment(id)).subscription
      if (subId) {
        const { data } = await db.from('asaas_subscriptions')
          .select('id, status, plan_id, started_at, current_period_end, last_paid_cycle, past_due_since, cancel_reason, card_last4')
          .eq('id', subId)
          .maybeSingle()
        console.log('[replay] assinatura:', data)
      }
    }

    if (process.env.ASAAS_REPLAY_CRON_AT) {
      const at = new Date(process.env.ASAAS_REPLAY_CRON_AT)
      if (!Number.isFinite(at.getTime())) throw new Error('ASAAS_REPLAY_CRON_AT inválido (ISO, ex.: 2027-01-15T04:00:00Z)')
      const { settleAsaasSubscriptions } = await import('@/lib/asaas/monthly')
      const { monthlyDeps } = await import('@/lib/asaas/monthly-runtime')
      const out = await settleAsaasSubscriptions({ ...monthlyDeps(db), now: () => at })
      console.log(`[replay] cron do mensal em ${at.toISOString()}:`, out)
      expect(out.failed).toBe(0)
    }

    if (!events.length && !process.env.ASAAS_REPLAY_CRON_AT) {
      console.log('[replay] nada a entregar: defina ASAAS_REPLAY_EVENTS e/ou ASAAS_REPLAY_CRON_AT')
    }
  }, 120_000)
})
