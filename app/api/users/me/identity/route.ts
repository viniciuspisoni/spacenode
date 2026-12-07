// GET / PUT /api/users/me/identity
//
// PUT recebe multipart/form-data:
//   logo:                  File (opcional)
//   remove_logo:           '1' (opcional)
//   name:                  string
//   subtitle:              string
//   email_contact:         string
//   social_link:           string
//   accent_color_mode:     'fixed' | 'derived_from_dna'
//   accent_color_fixed:    '#RRGGBB' ou '#RGB' (opcional)
//   footer_message:        string
//   white_label_enabled:   '1' / '0' — '1' só do Pro em diante (403 abaixo disso)
//
// Textos passam por normalizeIdentityText (o mesmo do editor): limites de
// tamanho, e-mail válido, social gravado como @perfil ou https://…

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { signStorageUrl } from '@/lib/storage/signed'
import { LOGO_FORMATS_LABEL, LOGO_MAX_BYTES, detectLogoType, logoExtension } from '@/lib/spaces/logo-upload'
import { normalizeHex, normalizeIdentityText, type IdentityField } from '@/lib/spaces/identity-form'
import { hasWhiteLabel } from '@/lib/plans'

const TEXT_FIELDS: Record<IdentityField, string> = {
  name:     'name',
  subtitle: 'subtitle',
  email:    'email_contact',
  social:   'social_link',
  footer:   'footer_message',
}

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const { data } = await supabase
    .from('architect_identity')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle()
  // Assina logo_url (architect-identity vira bucket privado; no-op enquanto público).
  const identity = data
    ? { ...data, logo_url: await signStorageUrl(createAdminClient(), data.logo_url as string | null) }
    : null
  return NextResponse.json({ identity })
}

export async function PUT(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const fd = await req.formData()
  const update: Record<string, unknown> = { user_id: user.id }

  const text = (key: string): string | null => {
    const v = fd.get(key)
    return typeof v === 'string' ? v : null
  }

  // Textos: a mesma regra do editor (lib/spaces/identity-form). Só os campos
  // enviados mudam; os outros ficam como estão.
  const sent = (Object.keys(TEXT_FIELDS) as IdentityField[]).filter(f => text(TEXT_FIELDS[f]) !== null)
  if (sent.length > 0) {
    const { values, errors } = normalizeIdentityText({
      name:     text('name') ?? 'x',
      subtitle: text('subtitle') ?? '',
      email:    text('email_contact') ?? '',
      social:   text('social_link') ?? '',
      footer:   text('footer_message') ?? '',
    })
    const firstError = sent.map(f => errors[f]).find(Boolean)
    if (firstError) {
      return NextResponse.json({ error: firstError, field: sent.find(f => errors[f]) }, { status: 400 })
    }
    if (sent.includes('name'))     update.name           = values.name
    if (sent.includes('subtitle')) update.subtitle       = values.subtitle
    if (sent.includes('email'))    update.email_contact  = values.email_contact
    if (sent.includes('social'))   update.social_link    = values.social_link
    if (sent.includes('footer'))   update.footer_message = values.footer_message
  }

  const accentMode = text('accent_color_mode')
  if (accentMode === 'fixed' || accentMode === 'derived_from_dna') {
    update.accent_color_mode = accentMode
  }
  const accentFixed = text('accent_color_fixed')
  if (accentFixed) {
    const hex = normalizeHex(accentFixed)
    if (!hex) {
      return NextResponse.json({ error: 'Cor inválida. Use o formato #RRGGBB.' }, { status: 400 })
    }
    update.accent_color_fixed = hex
  }

  const admin = createAdminClient()

  // White-label é do Pro em diante. Antes só o editor escondia a opção: um
  // PUT direto ligava em qualquer plano.
  const wl = text('white_label_enabled')
  if (wl !== null) {
    const wants = wl === '1' || wl === 'true'
    if (wants) {
      const { data: prof } = await admin.from('profiles').select('plan').eq('id', user.id).maybeSingle()
      if (!hasWhiteLabel(prof?.plan as string | undefined)) {
        return NextResponse.json({ error: 'White-label está disponível a partir do plano Pro.' }, { status: 403 })
      }
    }
    update.white_label_enabled = wants
  }

  // Logo upload
  const logo = fd.get('logo')
  const removeLogo = text('remove_logo') === '1'

  if (removeLogo) {
    update.logo_url = null
  } else if (logo instanceof File && logo.size > 0) {
    if (logo.size > LOGO_MAX_BYTES) {
      return NextResponse.json({ error: 'Logo maior que 2 MB' }, { status: 400 })
    }
    // Tipo pelos bytes, não pelo `type` do navegador: SVG (roda script no
    // bucket público) ou qualquer coisa renomeada para .png é recusada.
    const buffer = Buffer.from(await logo.arrayBuffer())
    const type = detectLogoType(buffer)
    if (!type) {
      return NextResponse.json(
        { error: `Formato de logo não suportado. Envie ${LOGO_FORMATS_LABEL}.` },
        { status: 400 },
      )
    }
    const key = `${user.id}/logo-${Date.now()}.${logoExtension(type)}`
    const { error: upErr } = await admin.storage
      .from('architect-identity')
      .upload(key, buffer, { contentType: type, upsert: true })
    if (upErr) {
      console.error('[identity.put] upload failed:', upErr)
      return NextResponse.json({ error: 'Erro ao salvar logo' }, { status: 500 })
    }
    const { data: { publicUrl } } = admin.storage.from('architect-identity').getPublicUrl(key)
    update.logo_url = publicUrl
  }

  // Upsert
  const { data, error } = await admin
    .from('architect_identity')
    .upsert(update, { onConflict: 'user_id' })
    .select('*')
    .single()
  if (error) {
    console.error('[identity.put] upsert failed:', error)
    return NextResponse.json({ error: 'Erro ao salvar identidade' }, { status: 500 })
  }
  const identity = { ...data, logo_url: await signStorageUrl(admin, data.logo_url as string | null) }
  return NextResponse.json({ identity })
}
