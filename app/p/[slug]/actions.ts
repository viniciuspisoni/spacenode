'use server'

// Destrava um pack protegido por senha: confere a senha e grava o cookie de
// acesso (httpOnly, preso ao pack e ao hash atual). Erro volta por query string
// para a própria página renderizar — sem estado de cliente.

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  PACK_COOKIE_MAX_AGE, PACK_PASSWORD_MAX,
  packAccessValue, packCookieName, verifyPackPassword,
} from '@/lib/packs/access'

export async function unlockPack(formData: FormData): Promise<void> {
  const slug = String(formData.get('slug') ?? '')
  const password = String(formData.get('password') ?? '')
  const back = `/p/${encodeURIComponent(slug)}`

  if (!slug || !password || password.length > PACK_PASSWORD_MAX) redirect(`${back}?erro=1`)

  const admin = createAdminClient()
  const { data: pack } = await admin
    .from('packs')
    .select('id, password_hash, expires_at')
    .eq('share_token', slug)
    .maybeSingle()

  const expired = pack?.expires_at ? new Date(pack.expires_at as string).getTime() < Date.now() : false
  if (!pack?.password_hash || expired || !verifyPackPassword(password, pack.password_hash as string)) {
    redirect(`${back}?erro=1`)
  }

  const cookieStore = await cookies()
  cookieStore.set(packCookieName(slug), packAccessValue(pack.id as string, pack.password_hash as string), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: PACK_COOKIE_MAX_AGE,
    path: '/p',
  })
  redirect(back)
}
