// POST /api/upscale3 — Ampliar 3.0. Aberto a todo usuário logado enquanto
// UPSCALE3_ENABLED=1 (lib/upscale3/access).
//
// Corpo JSON: { sourceKey, factor: 2 | 4 }. A imagem sobe DIRETO pro Storage
// (uploadDirect, área upscale-source); o binário não passa pela Vercel.
//
// Fluxo, na ordem:
//   1. portão (flag + usuário logado) e validação — tudo antes de cobrar
//   2. medidas REAIS no servidor (sharp) + orientação EXIF; entrada até 4096 px.
//      No 4×, acima de 2048 px a imagem é reduzida antes, para sair com 8192 px
//   3. classe da origem: desenho técnico puro → SeedVR2, o resto → Bria
//   4. débito de UPSCALE3_NODES (preço único, 2× ou 4×)
//   5. motor (com o Bria de reserva) → conferência do tamanho → JPEG q95 para
//      foto/render/print, PNG para desenho técnico → Histórico
//   6. falha depois do débito = estorno total. Os uploads no fal repetem até
//      3 vezes em erro passageiro antes de contar como falha
//   7. saída em 4K/8K (a que demora): aviso por Web Push, se o usuário ativou,
//      depois da resposta. Pronto abre o item no Histórico; falha avisa o
//      estorno. Ver lib/push/send.
//
// O Ampliar clássico (/api/upscale) segue intacto: o plugin do SketchUp e
// /app/upscale?classico=1 continuam nele.

import { NextRequest, NextResponse, after } from 'next/server'
import sharp from 'sharp'
import { trackSecondTool } from '@/lib/analytics/activation'
import { getRequestUser } from '@/lib/auth/request-user'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerId } from '@/lib/workspaces/context'
import { refundNodes } from '@/lib/billing/refund-nodes'
import { DIRECT_UPLOAD_AREAS, downloadDirectUpload } from '@/lib/storage/direct-upload'
// Server-only (sharp): direto do arquivo, nunca via lib/upscale/index.
import { normalizeSource, type NormalizeNote } from '@/lib/upscale/normalize-source'
import { classifySource, type SourceStats } from '@/lib/upscale/classify-source'
import type { SourceKind } from '@/lib/upscale/types'
import { isLongUpscale, upscaleFailedPush, upscaleReadyPush } from '@/lib/push/payload'
import { deferPushToUser } from '@/lib/push/send'
import { canUseUpscale3 } from '@/lib/upscale3/access'
import { UPSCALE3_ENGINES, UPSCALE3_NODES, chooseUpscale3Engine, upscale3Format } from '@/lib/upscale3/config'
import { runUpscale3, Upscale3Error, uploadToFal } from '@/lib/upscale3/engines'
import {
  UPSCALE3_MAX_INPUT_SIDE, UPSCALE3_MAX_OUTPUT_SIDE, engineInput, fitsUpscale3, isUpscale3Factor,
  resultDims,
} from '@/lib/upscale3/scale'

// O fal é configurado em lib/upscale3/engines, que faz todos os uploads e chamadas.
export const maxDuration = 300

const px = (n: number) => n.toLocaleString('pt-BR')

export async function POST(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  const admin = createAdminClient()
  if (!(await canUseUpscale3(admin, user))) return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })
  if (!process.env.FAL_KEY) return NextResponse.json({ error: 'Ampliar indisponível agora.' }, { status: 503 })

  // ── Validação (antes de qualquer débito) ──────────────────────────────────
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  const sourceKey = typeof body?.sourceKey === 'string' ? body.sourceKey : ''
  const factor = body?.factor
  if (!sourceKey) return NextResponse.json({ error: 'Envie a imagem.' }, { status: 400 })
  if (!isUpscale3Factor(factor)) return NextResponse.json({ error: 'Escala inválida.' }, { status: 400 })

  const src = await downloadDirectUpload(admin, DIRECT_UPLOAD_AREAS['upscale-source'], user.id, {}, sourceKey)
  if (!src.ok) return NextResponse.json({ error: src.message }, { status: src.status })

  // Medidas do servidor, nunca as do cliente: o teto depende delas. A
  // orientação EXIF é aplicada aqui (a saída é PNG, sem tag de orientação).
  let buffer: Buffer, mime: string, normalized: NormalizeNote
  let width: number, height: number
  try {
    const norm = await normalizeSource(src.buffer, src.mime)
    if (!norm.width || !norm.height) throw new Error('sem dimensões')
    buffer = norm.buffer
    mime = norm.mime
    width = norm.width
    height = norm.height
    normalized = norm.note
  } catch (err) {
    console.warn('[upscale3] leitura da origem falhou:', (err as Error).message)
    return NextResponse.json({ error: 'Não conseguimos ler esta imagem. Envie um JPG, PNG ou WebP.' }, { status: 400 })
  }

  const input = { width, height }
  if (!fitsUpscale3(input)) {
    return NextResponse.json({
      code: 'output_too_large',
      error: `Esta imagem já tem ${px(Math.max(width, height))} px no lado maior. O Ampliar aceita até ` +
        `${px(UPSCALE3_MAX_INPUT_SIDE)} px e entrega até ${px(UPSCALE3_MAX_OUTPUT_SIDE)} px. Nenhum node foi cobrado.`,
    }, { status: 400 })
  }

  // Classe da origem: best-effort, 40–90 ms de CPU. Falha = 'image' (Bria).
  let sourceKind: SourceKind = 'image'
  let sourceStats: SourceStats | null = null
  try {
    const c = await classifySource(buffer)
    sourceKind = c.kind
    sourceStats = c.stats
  } catch (err) {
    console.warn('[upscale3] classificação falhou (segue como imagem):', (err as Error).message)
  }
  const engine = chooseUpscale3Engine(sourceKind, input, factor)
  const format = upscale3Format(sourceKind)
  const nodes = UPSCALE3_NODES
  // Mesma regra da tela para oferecer os avisos (lib/push/payload).
  const notify = isLongUpscale(resultDims(input, factor))

  // No 4× acima de 2048 px: reduz antes, para a saída caber exato nos 8192 px
  // (é o que leva os renders em retrato do 3.0 a 8K). PNG para não somar perda
  // de JPEG. Antes do débito: se falhar, nada foi cobrado.
  const work = engineInput(input, factor)
  const reduced = work.width !== width || work.height !== height
  if (reduced) {
    try {
      buffer = await sharp(buffer).resize(work.width, work.height, { fit: 'fill', kernel: 'lanczos3' }).png().toBuffer()
      mime = 'image/png'
    } catch (err) {
      console.warn('[upscale3] redução antes do 4× falhou:', (err as Error).message)
      return NextResponse.json({ error: 'Não conseguimos preparar esta imagem. Tente 2× ou envie outra.' }, { status: 400 })
    }
  }

  // ── Débito ────────────────────────────────────────────────────────────────
  const { error: debitError } = await admin.rpc('consume_workspace_nodes', { user_id_input: user.id, amount: nodes })
  if (debitError) {
    if (debitError.code === 'P0001') {
      return NextResponse.json({ code: 'insufficient_balance', error: `Nodes insuficientes. Necessários: ${nodes}.`, required: nodes }, { status: 402 })
    }
    console.error('[upscale3] débito falhou:', debitError)
    return NextResponse.json({ error: 'Erro ao processar saldo.' }, { status: 500 })
  }

  // Só informativo: uma falha aqui não pode virar estorno de imagem entregue.
  const balanceNow = async () => {
    try {
      const payerId = (await getPayerId(admin, user.id)) ?? user.id
      const { data } = await admin.from('user_node_balance').select('total_balance').eq('user_id', payerId).single()
      return (data?.total_balance as number | undefined) ?? null
    } catch {
      return null
    }
  }

  const started = Date.now()
  try {
    const baseName = sourceKey.split('/').pop() ?? 'origem.jpg'
    const fileName = mime === 'image/png' ? baseName.replace(/\.[^.]+$/, '') + '.png' : baseName
    const { url: inputUrl } = await uploadToFal(new File([new Uint8Array(buffer)], fileName, { type: mime }))

    const out = await runUpscale3({ imageUrl: inputUrl, input: work, factor, engine, format })
    const ms = Date.now() - started
    const spec = UPSCALE3_ENGINES[out.engine]
    console.log('[upscale3] %s %d× %dx%d → %dx%d %s kind=%s em %d ms (recompressão %d ms)',
      out.engine, factor, width, height, out.width, out.height, out.format, sourceKind, ms, out.encodeMs)

    // Histórico: mesmo formato do Ampliar clássico (ambient 'upscale', style
    // 'upscale:<id>', lighting = escala), com o detalhe em upscale_meta.
    const row = {
      user_id: user.id,
      input_url: inputUrl,
      output_url: out.url,
      prompt: `ampliar 3.0 ${factor}x`,
      ambient: 'upscale',
      style: `upscale:${spec.styleKey}`,
      lighting: `${factor}x`,
      nodes_charged: nodes,
      fal_request_id: out.requestId,
      status: 'completed',
      completed_at: new Date().toISOString(),
      upscale_meta: {
        ampliar3: true,
        tab: 'resolution',
        mode_id: 'fidelity',
        scale: `${factor}x`,
        engine: out.engine,
        endpoint: out.endpoint,
        planned_engine: engine,
        attempts: out.attempts,
        est_usd: out.estUsd,
        input_dimensions: input,
        engine_input_dimensions: work,
        reduced_before_upscale: reduced,
        output_dimensions: { width: out.width, height: out.height },
        target_dimensions: resultDims(input, factor),
        resized_to_target: out.resized,
        achieved_factor: Math.round((out.width / width) * 100) / 100,
        effective_factor: factor,
        output_format: out.format,
        planned_format: format,
        output_bytes: out.bytes,
        master_png_bytes: out.masterBytes,
        encode_ms: out.encodeMs,
        upload_tries: out.uploadTries,
        encode_error: out.encodeError,
        source_normalized: normalized,
        source_kind: sourceKind,
        source_stats: sourceStats,
        fallback_used: out.engine !== engine,
        total_duration_ms: ms,
      },
    }
    const idOf = (data: unknown) => (data as { id?: string } | null)?.id ?? null
    let renderId: string | null = null
    const ins = await admin.from('renders').insert({ ...row, duration_ms: ms } as never).select('id').single()
    if (ins.error && (ins.error.code === 'PGRST204' || ins.error.code === '42703')) {
      renderId = idOf((await admin.from('renders').insert(row as never).select('id').single()).data)
    } else if (ins.error) {
      console.error('[upscale3] insert em renders falhou (imagem entregue sem Histórico):', ins.error.code, ins.error.message)
    } else {
      renderId = idOf(ins.data)
    }

    // Sem linha no Histórico não há para onde o aviso levar: não avisa.
    if (notify && renderId) {
      deferPushToUser(admin, user.id, upscaleReadyPush({ renderId, width: out.width, height: out.height }))
    }

    after(() => trackSecondTool(admin, req, user.id, 'ampliar'))
    return NextResponse.json({
      url: out.url,
      width: out.width,
      height: out.height,
      bytes: out.bytes,
      format: out.format,
      factor,
      sourceKind,
      nodesCharged: nodes,
      durationMs: ms,
      totalBalance: await balanceNow(),
    })
  } catch (err) {
    const attempts = err instanceof Upscale3Error ? err.attempts : []
    console.error('[upscale3] falhou:', String((err as Error)?.message ?? err).slice(0, 300), JSON.stringify(attempts))
    const refunded = await refundNodes(admin, user.id, nodes, { module: 'upscale3', jobTable: 'renders' })
    if (notify) deferPushToUser(admin, user.id, upscaleFailedPush(refunded ? nodes : 0))
    const timeout = /timeout/i.test(String((err as Error)?.message ?? ''))
    return NextResponse.json({
      code: timeout ? 'provider_timeout' : 'provider_failed',
      error: (timeout
        ? 'O motor demorou demais para responder, normalmente é pico de uso. Tente de novo em alguns minutos.'
        : 'Não conseguimos ampliar esta imagem agora. Tente de novo.') +
        (refunded ? ` Seus ${nodes} nodes foram devolvidos.` : ''),
      refunded: refunded ? nodes : 0,
      totalBalance: await balanceNow(),
    }, { status: timeout ? 504 : 502 })
  }
}
