// /api/workspaces/reviews — revisão e aprovação da Equipe (Pro em diante).
//
// GET  ?kind=render|edit|vista&id=<uuid>
//      Estado da revisão de uma geração, para o painel de detalhes: se a
//      revisão existe para quem pergunta, se pode enviar/decidir e as rodadas.
// POST { kind, id, note? }                → quem fez a imagem envia para revisão
// POST { kind, id, note?, decision: 'approve' } → dono/admin aprova direto
//      (do mural, sem pedido; se houver rodada aberta, ela é a aprovada)

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  getGeneration, getTeamContext, isMissingRelation, listGenerationReviews, listMembers,
  setGenerationReviewStatus,
} from '@/lib/equipe/server'
import { isGenerationKind } from '@/lib/equipe/tools'
import { cleanNote } from '@/lib/equipe/reviews'
import { UUID_RE } from '@/lib/history/filters'
import { notifyReviewDecided, notifyReviewRequested } from '@/lib/equipe/notify'

export const dynamic = 'force-dynamic'

const THROTTLE_MS = 10 * 60 * 1000

export async function GET(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const kind = req.nextUrl.searchParams.get('kind')
  const id = req.nextUrl.searchParams.get('id') ?? ''
  if (!isGenerationKind(kind) || !UUID_RE.test(id)) {
    return NextResponse.json({ error: 'Geração inválida.' }, { status: 400 })
  }

  const admin = createAdminClient()
  const ctx = await getTeamContext(admin, user.id)
  const off = { enabled: false as const }
  // Revisão só existe em escritório com Equipe e com mais de uma pessoa.
  if (!ctx?.teamEnabled || ctx.ws.type !== 'office') return NextResponse.json(off)

  const gen = await getGeneration(admin, ctx.ws.workspaceId, kind, id)
  if (!gen) return NextResponse.json(off)
  const isAuthor = gen.userId === user.id
  if (!isAuthor && !ctx.isManager) return NextResponse.json(off)

  const [{ reviews, available }, members] = await Promise.all([
    listGenerationReviews(admin, kind, id),
    listMembers(admin, ctx.ws.workspaceId),
  ])
  if (!available || members.length < 2) return NextResponse.json(off)
  const names = new Map(members.map(m => [m.userId, m.name]))

  return NextResponse.json({
    enabled: true,
    isAuthor,
    isManager: ctx.isManager,
    reviews: reviews.map(r => ({
      id: r.id,
      status: r.status,
      requestNote: r.requestNote,
      reviewNote: r.reviewNote,
      reviewerName: r.reviewerId ? names.get(r.reviewerId) ?? null : null,
      createdAt: r.createdAt,
      decidedAt: r.decidedAt,
    })),
  })
}

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const body = await req.json().catch(() => ({} as Record<string, unknown>))
  const kind = body.kind
  const id = typeof body.id === 'string' ? body.id : ''
  if (!isGenerationKind(kind) || !UUID_RE.test(id)) {
    return NextResponse.json({ error: 'Geração inválida.' }, { status: 400 })
  }
  const note = cleanNote(body.note)
  const direct = body.decision === 'approve'

  const admin = createAdminClient()
  const ctx = await getTeamContext(admin, user.id)
  if (!ctx?.teamEnabled || ctx.ws.type !== 'office') {
    return NextResponse.json({ error: 'A revisão faz parte da Equipe, a partir do plano Pro.' }, { status: 403 })
  }
  const gen = await getGeneration(admin, ctx.ws.workspaceId, kind, id)
  if (!gen) return NextResponse.json({ error: 'Imagem não encontrada nesta equipe.' }, { status: 404 })

  const origin = req.nextUrl.origin

  // ── Aprovação direta (gestor) ────────────────────────────────────────────
  if (direct) {
    if (!ctx.isManager) return NextResponse.json({ error: 'Só o dono ou um admin aprova.' }, { status: 403 })
    const now = new Date().toISOString()
    const { data: open, error: openErr } = await admin.from('workspace_reviews')
      .update({ status: 'approved', reviewer_id: user.id, review_note: note, decided_at: now })
      .eq('generation_kind', kind).eq('generation_id', id).eq('status', 'pending')
      .select('id')
    if (openErr) return failure(openErr)
    if (!open?.length) {
      const { error } = await admin.from('workspace_reviews').insert({
        workspace_id: ctx.ws.workspaceId, generation_kind: kind, generation_id: id,
        author_id: gen.userId, requested_by: null, status: 'approved',
        reviewer_id: user.id, review_note: note, decided_at: now,
      })
      if (error) return failure(error)
    }
    await setGenerationReviewStatus(admin, kind, id, 'approved')
    await notifyReviewDecided(admin, ctx.ws, gen.userId, user.id, true, note, origin)
    return NextResponse.json({ ok: true, status: 'approved' })
  }

  // ── Pedido de revisão (quem fez a imagem) ────────────────────────────────
  if (gen.userId !== user.id) {
    return NextResponse.json({ error: 'Só quem fez a imagem pode enviar para revisão.' }, { status: 403 })
  }
  const { error } = await admin.from('workspace_reviews').insert({
    workspace_id: ctx.ws.workspaceId, generation_kind: kind, generation_id: id,
    author_id: user.id, requested_by: user.id, request_note: note,
  })
  if (error) {
    if (error.code === '23505') return NextResponse.json({ error: 'Esta imagem já está aguardando revisão.' }, { status: 409 })
    return failure(error)
  }
  // Volta a "gerada" se uma rodada anterior tinha aprovado.
  if (gen.reviewStatus === 'approved') await setGenerationReviewStatus(admin, kind, id, 'generated')

  // Um email por leva: se a pessoa já mandou outra nos últimos 10 minutos, o
  // gestor já foi avisado e vai ver as duas na fila.
  const since = new Date(Date.now() - THROTTLE_MS).toISOString()
  const { count } = await admin.from('workspace_reviews').select('id', { count: 'exact', head: true })
    .eq('workspace_id', ctx.ws.workspaceId).eq('requested_by', user.id).gte('created_at', since)
  if ((count ?? 0) <= 1) await notifyReviewRequested(admin, ctx.ws, user.id, note, origin)
  return NextResponse.json({ ok: true, status: 'pending' })
}

function failure(error: { code?: string; message?: string }) {
  if (isMissingRelation(error)) {
    return NextResponse.json({ error: 'A revisão ainda não está disponível.' }, { status: 503 })
  }
  console.error('[reviews]', error.message)
  return NextResponse.json({ error: 'Não foi possível salvar a revisão.' }, { status: 500 })
}
