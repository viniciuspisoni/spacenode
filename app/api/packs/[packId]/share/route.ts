// POST /api/packs/[packId]/share — gera o share_token e define validade/senha.
//
// Body opcional: { days?: 7|30|90, password?: string|null }.
//   - Sem controles (planos abaixo do Pro): link aberto, validade fixa de 90 dias.
//   - Pro em diante: validade escolhida e senha opcional. `password: null` ou ''
//     remove a senha; ausente mantém a que já existe.

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerId } from '@/lib/workspaces/context'
import { hasClientLinkControls } from '@/lib/plans'
import {
  PACK_DEFAULT_VALIDITY_DAYS, PACK_PASSWORD_MAX, PACK_PASSWORD_MIN,
  hashPackPassword, isValidPackValidity,
} from '@/lib/packs/access'
import { randomBytes } from 'crypto'

function makeToken(): string {
  return randomBytes(12).toString('base64url')
}

export async function POST(
  req:     NextRequest,
  context: { params: Promise<{ packId: string }> },
) {
  const { packId } = await context.params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const { data: pack, error: getErr } = await supabase
    .from('packs').select('id, share_token, vistas_ordered, password_hash').eq('id', packId).single()
  if (getErr || !pack) {
    return NextResponse.json({ error: 'Pack não encontrado' }, { status: 404 })
  }
  const ordered = (pack.vistas_ordered as unknown[]) ?? []
  if (ordered.length === 0) {
    return NextResponse.json({ error: 'Pack sem vistas selecionadas' }, { status: 409 })
  }

  const body = await req.json().catch(() => ({} as Record<string, unknown>))
  const wantsDays     = body.days !== undefined
  const wantsPassword = body.password !== undefined

  let controls = false
  if (wantsDays || wantsPassword) {
    const admin = createAdminClient()
    const payerId = (await getPayerId(supabase, user.id)) ?? user.id
    const { data: payer } = await admin.from('profiles').select('plan').eq('id', payerId).maybeSingle()
    controls = hasClientLinkControls(payer?.plan)
    if (!controls) {
      return NextResponse.json(
        { error: 'Senha e validade do link estão disponíveis a partir do plano Pro.' },
        { status: 403 },
      )
    }
  }

  let days: number = PACK_DEFAULT_VALIDITY_DAYS
  if (wantsDays) {
    if (!isValidPackValidity(body.days)) {
      return NextResponse.json({ error: 'Validade inválida.' }, { status: 400 })
    }
    days = body.days
  }

  const update: Record<string, unknown> = {}
  if (wantsPassword) {
    const raw = body.password
    if (raw === null || raw === '') {
      update.password_hash = null
    } else if (typeof raw !== 'string' || raw.length < PACK_PASSWORD_MIN || raw.length > PACK_PASSWORD_MAX) {
      return NextResponse.json(
        { error: `A senha precisa ter de ${PACK_PASSWORD_MIN} a ${PACK_PASSWORD_MAX} caracteres.` },
        { status: 400 },
      )
    } else {
      update.password_hash = hashPackPassword(raw)
    }
  }

  // Idempotente: se já tem token, mantém.
  const token = (pack.share_token as string | null) ?? makeToken()
  const expires = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()

  const { error: updErr } = await supabase
    .from('packs')
    .update({ ...update, share_token: token, expires_at: expires })
    .eq('id', packId)
  if (updErr) {
    console.error('[packs.share] update failed:', updErr)
    return NextResponse.json({ error: 'Erro ao gerar link' }, { status: 500 })
  }

  const hasPassword = wantsPassword
    ? update.password_hash !== null
    : Boolean(pack.password_hash)
  return NextResponse.json({ token, expires_at: expires, has_password: hasPassword })
}
