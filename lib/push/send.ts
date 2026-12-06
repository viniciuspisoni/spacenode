// Web Push · envio. SERVER-ONLY. É o PONTO ÚNICO de envio da plataforma:
// tudo que avisa o usuário passa por sendPushToUser (ou pelo atalho
// deferPushToUser, que agenda o envio para depois da resposta).
//
// Quem chama hoje:
//   • lib/video/jobs/service.ts (syncVideoJob) — o Animar termina ali, venha a
//     finalização do poll da tela ou do cron /api/cron/video-jobs;
//   • app/api/upscale3/route.ts — o Ampliar 3.0 termina dentro do próprio POST.
//
// Regras:
//   • desligado (lib/push/config → null) = no-op, sem nem ler o banco;
//   • manda para todos os aparelhos inscritos do usuário, em paralelo, com
//     timeout por envio — um serviço de push lento não segura os outros;
//   • 404/410 do serviço de push = inscrição morta (o usuário revogou, limpou
//     os dados do site, desinstalou o app): a linha é apagada na hora;
//   • qualquer outra falha só vai para o log. Aviso nunca derruba a geração.

import { after } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { webPushConfig, type WebPushConfig } from './config'
import type { PushPayload } from './payload'

type Admin = SupabaseClient

export const PUSH_TABLE = 'web_push_subscriptions'
/** Aparelhos por conta. A rota de inscrição poda o excedente (os mais antigos). */
export const MAX_DEVICES_PER_USER = 10
/** Quanto o serviço de push guarda o aviso se o aparelho estiver offline. */
export const PUSH_TTL_SECONDS = 24 * 60 * 60
const SEND_TIMEOUT_MS = 10_000

export interface StoredSubscription {
  id: string
  endpoint: string
  p256dh: string
  auth: string
}

export interface SenderOptions {
  vapidDetails: { subject: string; publicKey: string; privateKey: string }
  TTL: number
  urgency: 'normal'
  contentEncoding: 'aes128gcm'
  timeout: number
}

/** Mesmo contrato do web-push.sendNotification; injetável nos testes. */
export type PushSender = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  body: string,
  options: SenderOptions,
) => Promise<unknown>

export interface SendSummary {
  devices: number
  sent: number
  removed: number
  failed: number
}

const EMPTY: SendSummary = { devices: 0, sent: 0, removed: 0, failed: 0 }

/** 404/410: o serviço de push diz que a inscrição não existe mais. */
export function isGoneStatus(status: number | null): boolean {
  return status === 404 || status === 410
}

function statusOf(error: unknown): number | null {
  const code = (error as { statusCode?: unknown } | null)?.statusCode
  return typeof code === 'number' ? code : null
}

async function webPushSender(): Promise<PushSender> {
  // Import tardio: com a flag desligada o módulo nem carrega.
  const { sendNotification } = await import('web-push')
  return (subscription, body, options) => sendNotification(subscription, body, options)
}

export async function sendPushToUser(
  admin: Admin,
  userId: string,
  payload: PushPayload,
  deps: { config?: WebPushConfig | null; sender?: PushSender } = {},
): Promise<SendSummary> {
  const config = deps.config === undefined ? webPushConfig() : deps.config
  if (!config) return EMPTY

  const { data, error } = await admin
    .from(PUSH_TABLE)
    .select('id, endpoint, p256dh, auth')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(MAX_DEVICES_PER_USER)
  if (error) {
    console.error('[push] leitura das inscrições falhou:', error.code, error.message)
    return EMPTY
  }
  const rows = (data ?? []) as StoredSubscription[]
  if (rows.length === 0) return EMPTY

  const sender = deps.sender ?? await webPushSender()
  const body = JSON.stringify(payload)
  const options: SenderOptions = {
    vapidDetails: { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey },
    TTL: PUSH_TTL_SECONDS,
    urgency: 'normal',
    // RFC 8291. É o que o Safari exige; Chrome, Edge e Firefox aceitam.
    contentEncoding: 'aes128gcm',
    timeout: SEND_TIMEOUT_MS,
  }

  const results = await Promise.allSettled(rows.map(row =>
    sender({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, body, options),
  ))

  const gone: string[] = []
  let sent = 0
  let failed = 0
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') {
      sent++
      return
    }
    const status = statusOf(result.reason)
    if (isGoneStatus(status)) {
      gone.push(rows[i].id)
      return
    }
    failed++
    // Sem endpoint no log: ele funciona como credencial de envio.
    console.error('[push] envio falhou:', {
      status,
      host: hostOf(rows[i].endpoint),
      message: String((result.reason as Error)?.message ?? result.reason).slice(0, 200),
    })
  })

  if (gone.length > 0) {
    const { error: deleteError } = await admin.from(PUSH_TABLE).delete().in('id', gone)
    if (deleteError) console.error('[push] limpeza de inscrições expiradas falhou:', deleteError.code, deleteError.message)
  }

  return { devices: rows.length, sent, removed: gone.length, failed }
}

function hostOf(endpoint: string): string {
  try {
    return new URL(endpoint).hostname
  } catch {
    return '?'
  }
}

/**
 * Agenda o aviso para DEPOIS da resposta (next/server `after`): quem está
 * esperando o resultado na tela não paga a latência dos serviços de push.
 * Fora de uma requisição (script, teste) roda na hora. Nunca lança.
 */
export function deferPushToUser(admin: Admin, userId: string, payload: PushPayload): void {
  if (!webPushConfig()) return
  const run = () => sendPushToUser(admin, userId, payload)
    .catch(error => console.error('[push] envio falhou:', String((error as Error)?.message ?? error).slice(0, 200)))
  try {
    after(run)
  } catch {
    void run()
  }
}
