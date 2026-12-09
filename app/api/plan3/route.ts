// Planta Humanizada 3.0 — geração. Interna (lib/plan3/access) até o dono
// aprovar o motor no bench.
//
// Fluxo, na ordem:
//   1. portão (flag + equipe) e validação, com a planta baixada ANTES de cobrar
//   2. débito do clique (consume_workspace_nodes, igual ao Renderizar 3.0)
//   3. uma imagem no motor do momento (plan3Engine; Seedream 5.5 vai direto na
//      ModelArk quando SEEDREAM_ROUTE=ark, com o fal de reserva)
//   4. proporção acertada para os nomes alinharem (lib/plan3/output)
//   5. portão de tinta como REGISTRO (lib/ai/fidelity/ink-score): sem retry por nota
//      até o bench medir a distribuição real
//   6. bucket → linha em renders (ambient 'planta humanizada', como a clássica)
//   7. falhou depois do débito = estorno total
//
// Os nomes dos ambientes NÃO entram na imagem gravada: a tela desenha em
// vetor por cima (e o download assa junto). A leitura com os nomes que o
// usuário deixou vai em config_snapshot.plan3.reading.

import { NextRequest, NextResponse } from 'next/server'
import { getRequestUser } from '@/lib/auth/request-user'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerId } from '@/lib/workspaces/context'
import { refundNodes } from '@/lib/billing/refund-nodes'
import { generateImage, uploadToStorage } from '@/lib/ai/image-provider'
import { observeApiCall } from '@/lib/costs/observe'
import { assertSafeFetchUrl, fetchStorageBuffer } from '@/lib/storage/fetch'
import { canUsePlan3 } from '@/lib/plan3/access'
import { PLAN3_SOURCE_AREA, plan3Engine, plan3Nodes } from '@/lib/plan3/config'
import { buildPlan3Prompt } from '@/lib/plan3/prompt'
import { sanitizePlan3Reading } from '@/lib/plan3/read'
import { fitPlan3Output } from '@/lib/plan3/output'
import { computeInkScore, type InkScoreBreakdown } from '@/lib/ai/fidelity/ink-score'
import { isPlan3Style } from '@/lib/plan3/vocab'
import sharp from 'sharp'

export const maxDuration = 300

const GEN_TIMEOUT_MS = 170_000
const BUCKET_PATH = '/space-mestres/'

/** URL pública do bucket do SpaceNode, deste usuário, dentro de `dir`. */
function ownedUrl(url: unknown, userId: string, dir: string): url is string {
  if (typeof url !== 'string') return false
  try { assertSafeFetchUrl(url) } catch { return false }
  return url.includes(`${BUCKET_PATH}${userId}/${dir}/`)
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([p, new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error(`timeout ${ms} ms`)), ms) })])
  } finally { if (t) clearTimeout(t) }
}

export async function POST(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  const admin = createAdminClient()
  if (!(await canUsePlan3(admin, user))) return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })
  if (!process.env.FAL_KEY) return NextResponse.json({ error: 'Gerador indisponível.' }, { status: 503 })

  // ── Validação (antes de qualquer débito) ──────────────────────────────────
  let body: Record<string, unknown>
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Corpo inválido' }, { status: 400 }) }

  const inputUrl = body.inputUrl
  if (!ownedUrl(inputUrl, user.id, PLAN3_SOURCE_AREA)) {
    return NextResponse.json({ error: 'Envie a planta de novo.' }, { status: 400 })
  }
  const style = body.style ?? 'realista'
  if (!isPlan3Style(style)) return NextResponse.json({ error: 'Estilo inválido' }, { status: 400 })
  const reading = sanitizePlan3Reading(body.reading)
  // Sem ambiente lido não há onde pôr nome: o pedido de nomes cai sozinho.
  const labels = body.labels === true && !!reading && reading.rooms.length > 0

  let original: Buffer
  let originalDims: { width: number; height: number }
  try {
    original = await fetchStorageBuffer(inputUrl)
    const meta = await sharp(original).metadata()
    if (!meta.width || !meta.height) throw new Error('planta sem dimensões')
    originalDims = { width: meta.width, height: meta.height }
  } catch (err) {
    console.warn('[plan3] download da planta falhou:', String((err as Error)?.message ?? err).slice(0, 200))
    return NextResponse.json({ error: 'Não foi possível ler a planta. Envie de novo.' }, { status: 400 })
  }

  const spec = plan3Engine()
  const nodes = plan3Nodes(spec)

  // ── Débito ────────────────────────────────────────────────────────────────
  const { error: debitError } = await admin.rpc('consume_workspace_nodes', { user_id_input: user.id, amount: nodes })
  if (debitError) {
    if (debitError.code === 'P0001') {
      return NextResponse.json({ error: `Nodes insuficientes. Necessários: ${nodes}.` }, { status: 402 })
    }
    console.error('[plan3] débito falhou:', debitError)
    return NextResponse.json({ error: 'Erro ao processar saldo.' }, { status: 500 })
  }

  const started = Date.now()
  const prompt = buildPlan3Prompt({ style, reading, labels })
  try {
    const result = await withTimeout(
      generateImage({
        falEndpoint: spec.falEndpoint,
        falInput: { prompt, image_urls: [inputUrl], ...spec.params },
        timeoutMs: GEN_TIMEOUT_MS,
        context: `plan3/${spec.id}`,
        deliver: { kind: 'dataUrl' },
        observe: observeApiCall,
      }),
      GEN_TIMEOUT_MS + 5_000,
    )
    const img = result.images[0]
    if (!img?.url) throw new Error('resposta sem imagem')
    const res = await fetch(img.url)
    if (!res.ok) throw new Error(`download do resultado falhou: ${res.status}`)
    const fitted = await fitPlan3Output(Buffer.from(await res.arrayBuffer()), originalDims)

    // Registro, nunca portão: nota que falha vira null e a imagem é entregue.
    let ink: InkScoreBreakdown | null = null
    try { ink = await computeInkScore(original, fitted.png) } catch (err) {
      console.warn('[plan3] portão de tinta indisponível:', String((err as Error)?.message ?? err).slice(0, 200))
    }

    const url = await uploadToStorage(fitted.png, 'image/png', user.id, 'renders')
    const ms = Date.now() - started
    const labelsAligned = labels && fitted.aligned

    const { data: row, error: insertError } = await admin.from('renders').insert({
      user_id: user.id,
      input_url: inputUrl,
      output_url: url,
      prompt,
      ambient: 'planta humanizada',
      style,
      lighting: null,
      engine: spec.dbEngine,
      resolution: '2k',
      nodes_charged: nodes,
      fal_request_id: result.requestId ?? null,
      status: 'completed',
      completed_at: new Date().toISOString(),
      duration_ms: ms,
      config_snapshot: {
        tool: 'humanized_plan', module: 'apresentar', plan3: true, engine3: spec.id,
        style, labels, labelsAligned,
        reading,
        ink: ink ? { score: ink.score, lineRecall: ink.lineRecall, worstRegionRecall: ink.worstRegionRecall, aspectDelta: ink.aspectDelta } : null,
      },
      generation_log: {
        plan3: {
          endpoint: spec.falEndpoint, provider: result.provider, providerModel: result.providerModel,
          fallbackUsed: result.fallbackUsed, estUsd: spec.estUsd, aspectDelta: fitted.aspectDelta,
          output: { width: fitted.width, height: fitted.height }, ink,
        },
      },
    }).select('id').single()
    if (insertError) console.error('[plan3] insert em renders falhou (imagem entregue sem Histórico):', insertError.code, insertError.message)

    console.log(`[plan3] ok engine=${spec.id} provider=${result.provider} ms=${ms} ink=${ink?.score ?? 'n/a'} aspect=${fitted.aspectDelta.toFixed(4)} aligned=${fitted.aligned}`)

    const payerId = (await getPayerId(admin, user.id)) ?? user.id
    let totalBalance: number | null = null
    try {
      const { data: balance } = await admin.from('user_node_balance').select('total_balance').eq('user_id', payerId).single()
      totalBalance = balance?.total_balance ?? null
    } catch { /* saldo é cortesia: falha aqui não estorna imagem entregue */ }

    return NextResponse.json({
      url,
      renderId: row?.id ?? null,
      width: fitted.width,
      height: fitted.height,
      labelsAligned,
      nodesCharged: nodes,
      totalBalance,
    })
  } catch (err) {
    const message = String((err as Error)?.message ?? err).slice(0, 300)
    console.error('[plan3] geração falhou:', message)
    await refundNodes(admin, user.id, nodes, { module: 'plan3', jobTable: 'renders' })
    let totalBalance: number | null = null
    try {
      const payerId = (await getPayerId(admin, user.id)) ?? user.id
      const { data: balance } = await admin.from('user_node_balance').select('total_balance').eq('user_id', payerId).single()
      totalBalance = balance?.total_balance ?? null
    } catch { /* sem saldo na resposta */ }
    return NextResponse.json({
      error: message.startsWith('timeout')
        ? 'A geração passou do tempo. Seus nodes foram devolvidos. Tente de novo.'
        : 'Não conseguimos humanizar agora. Seus nodes foram devolvidos. Tente de novo.',
      refunded: nodes, totalBalance,
    }, { status: 502 })
  }
}
