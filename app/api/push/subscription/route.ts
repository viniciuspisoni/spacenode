// /api/push/subscription — inscrição do navegador nos avisos (Web Push).
//
//   GET    → { enabled, publicKey }: a tela só oferece os avisos quando o
//            servidor está ligado (WEB_PUSH_ENABLED=1 com chaves válidas).
//   POST   { subscription } → salva/atualiza a inscrição deste navegador.
//   DELETE { endpoint }     → apaga a inscrição deste navegador.
//
// Sempre autenticado. Escrita pelo service_role porque o endpoint identifica o
// NAVEGADOR: se outra conta ativar os avisos no mesmo navegador, a linha passa
// para ela (upsert por endpoint), e a RLS por usuário não deixaria trocar o
// dono. O user_id vem da sessão, nunca do corpo.
//
// Tabela: supabase/migrations/20261205120000_web_push_subscriptions.sql.

import { NextRequest, NextResponse } from 'next/server'
import { getRequestUser } from '@/lib/auth/request-user'
import { createAdminClient } from '@/lib/supabase/admin'
import { webPushConfig } from '@/lib/push/config'
import { MAX_ENDPOINT_LENGTH, parsePushSubscription } from '@/lib/push/subscription'
import { MAX_DEVICES_PER_USER, PUSH_TABLE } from '@/lib/push/send'

const NO_STORE = { 'Cache-Control': 'no-store' }

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE })
}

export async function GET(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return reply({ error: 'Não autorizado' }, 401)
  const config = webPushConfig()
  return reply({ enabled: !!config, publicKey: config?.publicKey ?? null })
}

export async function POST(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return reply({ error: 'Não autorizado' }, 401)
  if (!webPushConfig()) return reply({ error: 'Avisos desligados' }, 404)

  const body = await req.json().catch(() => null) as { subscription?: unknown } | null
  const parsed = parsePushSubscription(body?.subscription)
  if (!parsed.ok) return reply({ error: 'Inscrição inválida' }, 400)

  const admin = createAdminClient()
  const { endpoint, keys } = parsed.value
  const { error } = await admin.from(PUSH_TABLE).upsert({
    user_id: user.id,
    endpoint,
    p256dh: keys.p256dh,
    auth: keys.auth,
    user_agent: req.headers.get('user-agent')?.slice(0, 300) || null,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'endpoint' })
  if (error) {
    console.error('[push/subscription] gravação falhou:', error.code, error.message)
    return reply({ error: 'Não foi possível ativar os avisos agora.' }, 500)
  }

  // Teto de aparelhos por conta: poda os mais antigos. Best-effort.
  const { data: extra } = await admin.from(PUSH_TABLE).select('id')
    .eq('user_id', user.id).order('updated_at', { ascending: false })
    .range(MAX_DEVICES_PER_USER, MAX_DEVICES_PER_USER + 50)
  const extraIds = (extra ?? []).map(r => (r as { id: string }).id)
  if (extraIds.length > 0) await admin.from(PUSH_TABLE).delete().in('id', extraIds)

  return reply({ ok: true })
}

export async function DELETE(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return reply({ error: 'Não autorizado' }, 401)

  const body = await req.json().catch(() => null) as { endpoint?: unknown } | null
  const endpoint = body?.endpoint
  if (typeof endpoint !== 'string' || !endpoint || endpoint.length > MAX_ENDPOINT_LENGTH) {
    return reply({ error: 'Endpoint inválido' }, 400)
  }

  // Funciona com a flag desligada também: desligar avisos é sempre permitido.
  const admin = createAdminClient()
  const { error } = await admin.from(PUSH_TABLE).delete().eq('endpoint', endpoint).eq('user_id', user.id)
  if (error) {
    console.error('[push/subscription] remoção falhou:', error.code, error.message)
    return reply({ error: 'Não foi possível desligar os avisos agora.' }, 500)
  }
  return reply({ ok: true })
}
