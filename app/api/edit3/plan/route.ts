// Editar 3.0 — confere o pedido antes de cobrar. Não debita nodes.
//
// 1. lê o pedido (Gemini, ~US$ 0,001): tipo, alvo, cor, lugar
// 2. decide o tipo do catálogo (config.ts) — o preço sai daqui, não do modelo
// 3. acha a área: desenhada pelo usuário > caixa (inserir) > clique + texto
//    (SAM 3, só o que está sob o clique) > SAM 3 por texto com reserva; aplica
//    as regras do tipo
// 4. guarda a máscara no bucket (área edit3-mask) e devolve tudo para a tela
//
// A seleção custa centavos e fica por nossa conta: quem confere a área antes
// de gerar não paga por área errada (decisão de produto, docs/SPACENODE-3.0-EDITAR.md).

import { NextRequest, NextResponse } from 'next/server'
import sharp from 'sharp'
import { getRequestUser } from '@/lib/auth/request-user'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchStorageBuffer } from '@/lib/storage/fetch'
import { uploadToStorage } from '@/lib/ai/image-provider'
import { canUseEdit3 } from '@/lib/edit3/access'
import {
  EDIT3_KINDS, EDIT3_KINDS_OFF, EDIT3_OFF_MESSAGE, EDIT3_MASK_AREA, EDIT3_MAX_AREAS, EDIT3_MIN_SELECTION, EDIT3_RESULT_AREA, EDIT3_SOURCE_AREA,
  edit3Options, edit3SplitsAreas,
} from '@/lib/edit3/config'
import { kindFor, readEdit3, type Edit3Reading } from '@/lib/edit3/interpret'
import { coverage, maskFromImage, maskPng, splitAreas } from '@/lib/edit3/region'
import {
  Edit3SelectionEmpty, applyKindRules, parseEdit3Clicks, selectByBox, selectByClick, selectByText, type Edit3Selection,
} from '@/lib/edit3/segment'
import { ownedUrl } from '@/lib/edit3/urls'

export const maxDuration = 120

const MAX_MASK_BYTES = 3 * 1024 * 1024

export async function POST(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  const admin = createAdminClient()
  if (!(await canUseEdit3(admin, user))) return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })
  if (!process.env.FAL_KEY) return NextResponse.json({ error: 'Editor indisponível.' }, { status: 503 })

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Corpo inválido' }, { status: 400 }) }

  const inputUrl = body.inputUrl
  if (!ownedUrl(inputUrl, user.id, [EDIT3_SOURCE_AREA, EDIT3_RESULT_AREA])) {
    return NextResponse.json({ error: 'Envie a imagem de novo.' }, { status: 400 })
  }
  const instruction = typeof body.instruction === 'string' ? body.instruction.replace(/\s+/g, ' ').trim().slice(0, 500) : ''
  if (instruction.length < 3) return NextResponse.json({ error: 'Diga o que você quer mudar.' }, { status: 400 })
  const sampleUrl = body.sampleUrl == null ? null : body.sampleUrl
  if (sampleUrl !== null && !ownedUrl(sampleUrl, user.id, ['render/material'])) {
    return NextResponse.json({ error: 'Amostra inválida. Envie de novo.' }, { status: 400 })
  }

  let base: Buffer
  let w: number, h: number
  try {
    base = await fetchStorageBuffer(inputUrl)
    const meta = await sharp(base).metadata()
    w = meta.width ?? 0; h = meta.height ?? 0
    if (!w || !h) throw new Error('sem dimensões')
  } catch {
    return NextResponse.json({ error: 'Não foi possível ler a imagem. Envie de novo.' }, { status: 400 })
  }

  // ── 1–2. Leitura e tipo ─────────────────────────────────────────────────────
  let reading: Edit3Reading
  try {
    reading = await readEdit3(inputUrl, instruction, sampleUrl)
  } catch (err) {
    console.warn('[edit3/plan] leitura falhou:', String((err as Error)?.message ?? err).slice(0, 200))
    return NextResponse.json({ error: 'Não consegui entender o pedido agora. Tente de novo.' }, { status: 502 })
  }
  const kind = kindFor(reading, sampleUrl !== null)
  if (EDIT3_KINDS_OFF.has(kind)) {
    console.log(`[edit3/plan] user=${user.id} kind=${kind} desligado`)
    return NextResponse.json({ error: EDIT3_OFF_MESSAGE, kind }, { status: 422 })
  }
  const spec = EDIT3_KINDS[kind]

  // ── 3. Área ─────────────────────────────────────────────────────────────────
  let selection: Edit3Selection | null = null
  // O clique não serve para inserir (o objeto ainda não existe): lá vale a caixa.
  const clicks = kind === 'inserir' ? [] : parseEdit3Clicks(body.clicks)
  if (spec.needsMask) {
    const drawn = typeof body.maskDataUrl === 'string' ? body.maskDataUrl : null
    try {
      if (drawn) {
        const b64 = drawn.slice(drawn.indexOf(',') + 1)
        const buf = Buffer.from(b64, 'base64')
        if (!buf.length || buf.length > MAX_MASK_BYTES) throw new Error('máscara inválida')
        const m = await maskFromImage(buf, w, h)
        if (coverage(m) < EDIT3_MIN_SELECTION) throw new Edit3SelectionEmpty()
        selection = { mask: m, via: 'manual', calls: 0 }
      } else if (kind === 'inserir') {
        if (!reading.caixa) throw new Edit3SelectionEmpty()
        selection = selectByBox(reading.caixa, w, h)
      } else if (clicks.length) {
        selection = await selectByClick(inputUrl, reading.alvoEn, reading.alvoSimplesEn, clicks, w, h)
      } else {
        selection = await selectByText(inputUrl, reading.alvoEn, reading.alvoSimplesEn, w, h)
      }
    } catch (err) {
      if (err instanceof Edit3SelectionEmpty) {
        const what = kind === 'inserir' ? 'onde colocar' : (reading.alvoEn ? `“${reading.alvoEn}”` : 'a área')
        return NextResponse.json({
          error: clicks.length && !drawn
            ? `Não achei ${what} onde você clicou. Clique bem em cima dele ou marque com o pincel.`
            : `Não achei ${what} na imagem. Marque a área com o pincel e confira de novo.`,
          needsMark: true, kind, resumo: reading.resumo,
        }, { status: 422 })
      }
      console.error('[edit3/plan] seleção falhou:', err)
      return NextResponse.json({ error: 'Não foi possível selecionar a área agora. Tente de novo.' }, { status: 502 })
    }
  }

  // ── 4. Máscara final ────────────────────────────────────────────────────────
  let maskUrl: string | null = null
  let cov = 0
  let areas = 1
  if (selection) {
    const finalMask = applyKindRules(kind, selection.mask, w, h)
    cov = coverage(finalMask)
    if (edit3SplitsAreas(kind, spec.engine)) areas = splitAreas(finalMask, w, h, { maxAreas: EDIT3_MAX_AREAS }).length
    try {
      maskUrl = await uploadToStorage(await maskPng(finalMask, w, h), 'image/png', user.id, EDIT3_MASK_AREA)
    } catch (err) {
      console.error('[edit3/plan] upload da máscara falhou:', err)
      return NextResponse.json({ error: 'Não foi possível guardar a seleção. Tente de novo.' }, { status: 502 })
    }
  }

  console.log(`[edit3/plan] user=${user.id} tipo=${reading.tipo} kind=${kind} via=${selection?.via ?? '-'} cliques=${clicks.length} cobertura=${(cov * 100).toFixed(1)}% areas=${areas}`)

  return NextResponse.json({
    kind,
    label: spec.label,
    nodes: spec.nodes,
    options: edit3Options(kind, areas),
    areas,
    resumo: reading.resumo,
    maskUrl,
    coverage: cov,
    paintHex: kind === 'pintura' ? reading.corHex : null,
    darker: kind === 'exposicao' ? reading.escurecer : false,
    via: selection?.via ?? null,
  })
}
