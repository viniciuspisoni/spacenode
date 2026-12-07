// Editar 3.0 — a edição. Interno (lib/edit3/access) até o lançamento.
//
// Fluxo, na ordem (o mesmo do Renderizar 3.0):
//   1. portão e validação — tudo antes de cobrar
//   2. débito do clique inteiro (consume_workspace_nodes); pintura e exposição
//      custam 0 e não debitam
//   3. as opções do tipo, em paralelo (Flash: 2; os outros: 1). "Tentar de
//      novo" (attempt 2) usa o motor de reserva do tipo — no remover, o Flash
//   4. por opção: resultado → bucket (área edit3) → linha em edit_v3_jobs, a
//      tabela que a aba Edições do Histórico já lê
//   5. estorno da parte de cada opção que falhou
//
// O tipo vem do /api/edit3/plan, mas a rota não confia no cliente para o
// preço: preço e motor saem do catálogo (config.ts) a partir do tipo, e o
// cliente só consegue pedir o motor que paga.

import { NextRequest, NextResponse } from 'next/server'
import sharp from 'sharp'
import { getRequestUser } from '@/lib/auth/request-user'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerId } from '@/lib/workspaces/context'
import { refundNodes } from '@/lib/billing/refund-nodes'
import { uploadToStorage } from '@/lib/ai/image-provider'
import { fetchStorageBuffer } from '@/lib/storage/fetch'
import { canUseEdit3 } from '@/lib/edit3/access'
import {
  EDIT3_KINDS, EDIT3_KINDS_OFF, EDIT3_OFF_MESSAGE, EDIT3_MASK_AREA, EDIT3_MAX_AREAS, edit3SplitsAreas, EDIT3_RESULT_AREA, EDIT3_SOURCE_AREA, edit3Shares, isEdit3Kind,
} from '@/lib/edit3/config'
import { Edit3EngineError, runEdit3Areas } from '@/lib/edit3/engines'
import { hexRgb, maskFromImage, splitAreas } from '@/lib/edit3/region'
import { ownedUrl } from '@/lib/edit3/urls'

// O bucket recusa objeto acima de 15 MB, e um PNG de 4096 px com textura
// (piso, madeira) passa disso. Acima do teto, grava JPEG de alta qualidade:
// sem diferença visível, e a geração já paga não se perde no upload.
const PNG_MAX_BYTES = 14 * 1024 * 1024

async function fitForStorage(png: Buffer): Promise<{ buffer: Buffer; mime: string }> {
  if (png.length <= PNG_MAX_BYTES) return { buffer: png, mime: 'image/png' }
  for (const quality of [95, 90, 85]) {
    const jpg = await sharp(png).jpeg({ quality, chromaSubsampling: '4:4:4', mozjpeg: true }).toBuffer()
    if (jpg.length <= PNG_MAX_BYTES) return { buffer: jpg, mime: 'image/jpeg' }
  }
  return { buffer: await sharp(png).jpeg({ quality: 80, mozjpeg: true }).toBuffer(), mime: 'image/jpeg' }
}

export const runtime = 'nodejs'
export const maxDuration = 300

interface OptionResult {
  ok: boolean
  url: string | null
  jobId: string | null
  error: string | null
  ms: number
}

export async function POST(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  const admin = createAdminClient()
  if (!(await canUseEdit3(admin, user))) return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })

  // ── Validação (antes de qualquer débito) ──────────────────────────────────
  let body: Record<string, unknown>
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Corpo inválido' }, { status: 400 }) }

  if (!isEdit3Kind(body.kind)) return NextResponse.json({ error: 'Pedido inválido. Confira de novo.' }, { status: 400 })
  const kind = body.kind
  if (EDIT3_KINDS_OFF.has(kind)) return NextResponse.json({ error: EDIT3_OFF_MESSAGE }, { status: 400 })
  const spec = EDIT3_KINDS[kind]
  const attempt = body.attempt === 2 ? 2 : 1
  const engine = attempt === 2 ? spec.retryEngine : spec.engine

  const inputUrl = body.inputUrl
  if (!ownedUrl(inputUrl, user.id, [EDIT3_SOURCE_AREA, EDIT3_RESULT_AREA])) {
    return NextResponse.json({ error: 'Envie a imagem de novo.' }, { status: 400 })
  }
  const instruction = typeof body.instruction === 'string' ? body.instruction.replace(/\s+/g, ' ').trim().slice(0, 500) : ''
  if (instruction.length < 3) return NextResponse.json({ error: 'Diga o que você quer mudar.' }, { status: 400 })

  const maskUrl = body.maskUrl == null ? null : body.maskUrl
  if (spec.needsMask && !ownedUrl(maskUrl, user.id, [EDIT3_MASK_AREA])) {
    return NextResponse.json({ error: 'Confira a área de novo antes de editar.' }, { status: 400 })
  }
  const paintHex = typeof body.paintHex === 'string' && hexRgb(body.paintHex) ? body.paintHex : null
  if (engine === 'recolor' && !paintHex) return NextResponse.json({ error: 'Diga a cor da pintura.' }, { status: 400 })
  const sampleUrl = body.sampleUrl == null ? null : body.sampleUrl
  if (sampleUrl !== null && !ownedUrl(sampleUrl, user.id, ['render/material'])) {
    return NextResponse.json({ error: 'Amostra inválida. Envie de novo.' }, { status: 400 })
  }
  if (kind === 'amostra' && !sampleUrl) return NextResponse.json({ error: 'Anexe a amostra de novo.' }, { status: 400 })

  // Base e máscara baixadas antes do débito (falha = 400 barato).
  let base: Buffer, w: number, h: number
  let mask: Uint8Array | null = null
  try {
    base = await fetchStorageBuffer(inputUrl)
    const meta = await sharp(base).metadata()
    w = meta.width ?? 0; h = meta.height ?? 0
    if (!w || !h) throw new Error('sem dimensões')
    if (spec.needsMask) mask = await maskFromImage(await fetchStorageBuffer(maskUrl as string), w, h)
  } catch {
    return NextResponse.json({ error: 'Não foi possível ler a imagem ou a área. Confira de novo.' }, { status: 400 })
  }

  // Áreas separadas (duas cadeiras): um recorte por área, 1 opção, mesmo preço.
  const areas = mask && edit3SplitsAreas(kind, engine) ? splitAreas(mask, w, h, { maxAreas: EDIT3_MAX_AREAS }) : (mask ? [mask] : [])
  const nodes = spec.nodes
  const shares = edit3Shares(kind, areas.length)

  // ── Débito ────────────────────────────────────────────────────────────────
  if (nodes > 0) {
    const { error: debitError } = await admin.rpc('consume_workspace_nodes', { user_id_input: user.id, amount: nodes })
    if (debitError) {
      if (debitError.code === 'P0001') return NextResponse.json({ error: `Nodes insuficientes. Necessários: ${nodes}.` }, { status: 402 })
      console.error('[edit3] débito falhou:', debitError)
      return NextResponse.json({ error: 'Erro ao processar saldo.' }, { status: 500 })
    }
  }

  const runOption = async (share: number): Promise<OptionResult> => {
    const started = Date.now()
    try {
      const out = await runEdit3Areas({
        kind, engine, base, w, h, baseUrl: inputUrl, mask, instruction, paintHex, sampleUrl,
        darker: body.darker === true,
      }, areas)
      const file = await fitForStorage(out.png)
      const url = await uploadToStorage(file.buffer, file.mime, user.id, EDIT3_RESULT_AREA)
      const ms = Date.now() - started
      // Histórico (aba Edições). Best-effort: a imagem já é do usuário.
      const { data: row, error: insertError } = await admin.from('edit_v3_jobs').insert({
        user_id: user.id,
        action_type: spec.actionType,
        status: 'completed',
        source_image_url: inputUrl,
        mask_url: maskUrl,
        prompt: instruction,
        instruction,
        provider: out.provider,
        model: out.model ? `edit3:${kind}:${out.model}` : `edit3:${kind}`,
        request_id: out.requestId,
        result_image_url: url,
        nodes_cost: share,
        charged: share > 0,
        quality_mode: 'standard',
        reference_count: sampleUrl ? 1 : 0,
        completed_at: new Date().toISOString(),
      }).select('id').single()
      if (insertError) console.error('[edit3] insert em edit_v3_jobs falhou (imagem entregue sem Histórico):', insertError.code, insertError.message)
      console.log(`[edit3] ok user=${user.id} kind=${kind} motor=${engine} tentativa=${attempt} areas=${Math.max(1, areas.length)} usd=${out.usd.toFixed(4)} nodes=${share} ms=${ms}`)
      return { ok: true, url, jobId: row?.id ?? null, error: null, ms }
    } catch (err) {
      const message = String((err as Error)?.message ?? err).slice(0, 300)
      console.error(`[edit3] opção falhou kind=${kind} motor=${engine}:`, message, err instanceof Edit3EngineError ? '' : err)
      return { ok: false, url: null, jobId: null, error: message, ms: Date.now() - started }
    }
  }

  const results = await Promise.all(shares.map(s => runOption(s)))

  // ── Estorno da parte de quem falhou ────────────────────────────────────────
  const refund = results.reduce((sum, r, i) => sum + (r.ok ? 0 : shares[i]), 0)
  if (refund > 0) await refundNodes(admin, user.id, refund, { module: 'edit3', jobTable: 'edit_v3_jobs' })

  const payerId = (await getPayerId(admin, user.id)) ?? user.id
  const { data: balance } = await admin.from('user_node_balance').select('total_balance').eq('user_id', payerId).single()

  const outputs = results.filter(r => r.ok).map(r => ({ url: r.url!, jobId: r.jobId }))
  if (!outputs.length) {
    return NextResponse.json({
      error: nodes > 0 ? 'Não conseguimos editar agora. Seus nodes foram devolvidos. Tente de novo.' : 'Não conseguimos editar agora. Tente de novo.',
      refunded: refund, totalBalance: balance?.total_balance ?? null,
    }, { status: 502 })
  }
  return NextResponse.json({
    outputs,
    failed: results.length - outputs.length,
    nodesCharged: nodes - refund,
    refunded: refund,
    totalBalance: balance?.total_balance ?? null,
  })
}
