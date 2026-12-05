// /api/blocos3d3 — Blocos 3D 3.0 (foto → bloco para SketchUp, Archicad, Revit).
//
// POST cria o job, no padrão fila + polling do Blocos 3D clássico:
//   1. portão (BLOCOS3D3_ENABLED + equipe interna), body { sourceKeys, info,
//      dimsCm }: as fotos já subiram direto ao Storage (área blocos3d-source)
//   2. débito atômico ANTES da geração (consume_workspace_nodes; P0001 → 402)
//   3. manda as fotos (URLs assinadas, TTL curto) para o motor no fal
//   4. grava blocos3d_jobs com options.v = 3 e devolve { jobId }; quem
//      acompanha e finaliza é GET /api/blocos3d3/[jobId]
// Preço único: uma foto ou quatro custam o mesmo (BLOCOS3D3_NODES).
//
// GET lista os últimos blocos 3.0 do usuário (sem URLs de modelo).

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerId } from '@/lib/workspaces/context'
import { refundNodes } from '@/lib/billing/refund-nodes'
import { DIRECT_UPLOAD_AREAS, verifyDirectUpload } from '@/lib/storage/direct-upload'
import { signStorageKey } from '@/lib/storage/signed'
import { canUseBlocos3D3 } from '@/lib/blocos3d3/access'
import { BLOCOS3D3_ENGINE, BLOCOS3D3_ENGINES, BLOCOS3D3_NODES } from '@/lib/blocos3d3/config'
import { engineConfigured, submitBlock } from '@/lib/blocos3d3/engines'
import { normalizeBlockInfo, normalizeDimsCm, orderedViews, VIEW_SLOTS, type ViewSlot } from '@/lib/blocos3d3/shared'
import { BLOCOS3D3_COLUMNS, toBlocos3D3View, type Blocos3D3JobRow, type Blocos3D3Options } from '@/lib/blocos3d3/view'

export const maxDuration = 60

const SOURCE_SIGNED_TTL_SECONDS = 60 * 60
const LIST_LIMIT = 24

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const admin = createAdminClient()
  if (!(await canUseBlocos3D3(admin, user))) return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })

  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  const raw = (body?.sourceKeys ?? {}) as Record<string, unknown>
  const keys: Partial<Record<ViewSlot, string>> = {}
  for (const slot of VIEW_SLOTS) {
    if (typeof raw[slot] === 'string' && raw[slot]) keys[slot] = raw[slot] as string
  }
  if (!keys.front) return NextResponse.json({ error: 'Envie a foto da frente.' }, { status: 400 })
  const ordered = orderedViews(keys)
  if (!ordered) {
    return NextResponse.json(
      { error: 'Envie as fotos em sequência: frente, esquerda, trás, direita.' },
      { status: 400 },
    )
  }

  const engine = BLOCOS3D3_ENGINE
  if (!engineConfigured()) {
    return NextResponse.json({ error: 'Geração indisponível no momento.' }, { status: 503 })
  }
  const images = ordered.slice(0, BLOCOS3D3_ENGINES[engine].maxImages)

  const info = normalizeBlockInfo(body?.info)
  const dimsCm = normalizeDimsCm(body?.dimsCm)

  // ── Fotos: confere cada upload direto (dono, área, tamanho, tipo) ──────────
  const area = DIRECT_UPLOAD_AREAS['blocos3d-source']
  const verified = await Promise.all(images.map(k => verifyDirectUpload(admin, area, user.id, {}, k)))
  const bad = verified.find(v => !v.ok)
  if (bad && !bad.ok) return NextResponse.json({ error: bad.message }, { status: bad.status })
  const frontUrl = (verified[0] as { ok: true; url: string }).url

  const nodes = BLOCOS3D3_NODES

  // ── Débito atômico ANTES da geração ─────────────────────────────────────────
  const { error: debitError } = await admin.rpc('consume_workspace_nodes', {
    user_id_input: user.id,
    amount: nodes,
  })
  if (debitError) {
    if (debitError.code === 'P0001') {
      return NextResponse.json({ error: `Nodes insuficientes. Necessários: ${nodes}.`, needed: nodes }, { status: 402 })
    }
    console.error('[blocos3d3] consume_workspace_nodes falhou:', debitError)
    return NextResponse.json({ error: 'Erro ao processar o saldo.' }, { status: 500 })
  }

  try {
    const signed = await Promise.all(images.map(async k => {
      const url = await signStorageKey(admin, area.bucket, k, SOURCE_SIGNED_TTL_SECONDS)
      if (!url) throw new Error('Falha ao assinar a foto')
      return url
    }))

    // As medidas digitadas também vão para o motor que aceita (Rodin).
    const { requestId, endpoint } = await submitBlock(engine, signed, dimsCm)

    const options: Blocos3D3Options = {
      v: 3,
      engine_key: engine,
      source_keys: images,
      image_count: images.length,
      info,
      dims_cm: dimsCm,
      phase: 'fila',
      finalize_lease: null,
    }
    const { data: job, error: insertError } = await admin
      .from('blocos3d_jobs')
      .insert({
        user_id: user.id,
        status: 'processing',
        provider: 'fal',
        engine: endpoint,
        provider_task_id: requestId,
        input_image_url: frontUrl,
        quality: 'standard',
        options,
        nodes_cost: nodes,
        charged: true,
      })
      .select('id')
      .single()

    if (insertError || !job) {
      console.error('[blocos3d3] INSERT FALHOU (geração já criada no fal, investigar):', {
        error: insertError, userId: user.id, endpoint, requestId,
      })
      throw new Error('Falha ao registrar o job')
    }

    // Saldo pós-débito da bolsa do pagador. Best-effort: com o job gravado, um
    // erro aqui não pode cair no estorno abaixo.
    let credits: number | undefined
    try {
      const payerId = (await getPayerId(admin, user.id)) ?? user.id
      const { data: balance } = await admin
        .from('user_node_balance')
        .select('total_balance')
        .eq('user_id', payerId)
        .single()
      credits = balance?.total_balance ?? undefined
    } catch (e) {
      console.warn('[blocos3d3] leitura de saldo falhou (não crítico):', (e as Error)?.message)
    }

    return NextResponse.json({ jobId: job.id, nodesCharged: nodes, credits })
  } catch (err: unknown) {
    // Estorno verificado só ANTES de o job existir; depois, quem estorna é o poll.
    await refundNodes(admin, user.id, nodes, { module: 'blocos3d3', jobTable: 'blocos3d_jobs' })
    console.error('[blocos3d3] erro ao iniciar:', (err as Error)?.message ?? err)
    return NextResponse.json({ error: 'Não deu para iniciar a geração. Seus nodes voltaram. Tente de novo.' }, { status: 502 })
  }
}

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const admin = createAdminClient()
  if (!(await canUseBlocos3D3(admin, user))) return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })

  // Client do usuário: o RLS só devolve os próprios jobs.
  const { data, error } = await supabase
    .from('blocos3d_jobs')
    .select(BLOCOS3D3_COLUMNS)
    .eq('options->>v', '3')
    .order('created_at', { ascending: false })
    .limit(LIST_LIMIT)

  if (error) {
    console.error('[GET /api/blocos3d3]', error)
    return NextResponse.json({ error: 'Falha ao carregar seus blocos' }, { status: 500 })
  }
  const jobs = await Promise.all(
    ((data ?? []) as unknown as Blocos3D3JobRow[]).map(row => toBlocos3D3View(admin, row, { includeModels: false })),
  )
  return NextResponse.json({ jobs })
}
