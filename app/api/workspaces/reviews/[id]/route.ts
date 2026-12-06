// POST /api/workspaces/reviews/[id] — decide uma rodada aberta.
//   { action: 'approve', note? }          → dono/admin aprova
//   { action: 'request_changes', note }   → dono/admin pede ajuste (comentário obrigatório)
//   { action: 'cancel' }                  → quem enviou desiste

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getTeamContext, isMissingRelation, rowToReview, setGenerationReviewStatus } from '@/lib/equipe/server'
import { canActOnReview, cleanNote, isReviewAction, noteRequired, statusAfter } from '@/lib/equipe/reviews'
import { notifyReviewDecided } from '@/lib/equipe/notify'
import { UUID_RE } from '@/lib/history/filters'

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Revisão inválida.' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const body = await req.json().catch(() => ({} as Record<string, unknown>))
  const action = body.action
  if (!isReviewAction(action)) return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 })
  const note = cleanNote(body.note)
  if (noteRequired(action) && !note) {
    return NextResponse.json({ error: 'Escreva o que precisa mudar.' }, { status: 400 })
  }

  const admin = createAdminClient()
  const ctx = await getTeamContext(admin, user.id)
  if (!ctx?.teamEnabled) return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 })

  const { data: row, error: readErr } = await admin.from('workspace_reviews')
    .select('id, workspace_id, generation_kind, generation_id, author_id, requested_by, request_note, status, reviewer_id, review_note, created_at, decided_at')
    .eq('id', id).maybeSingle()
  if (readErr) {
    if (isMissingRelation(readErr)) return NextResponse.json({ error: 'A revisão ainda não está disponível.' }, { status: 503 })
    return NextResponse.json({ error: 'Não foi possível ler a revisão.' }, { status: 500 })
  }
  if (!row || row.workspace_id !== ctx.ws.workspaceId) {
    return NextResponse.json({ error: 'Revisão não encontrada.' }, { status: 404 })
  }
  const review = rowToReview(row)
  if (!canActOnReview(action, { isManager: ctx.isManager, isAuthor: review.authorId === user.id }, review.status)) {
    return NextResponse.json({
      error: review.status === 'pending' ? 'Sem permissão.' : 'Esta revisão já foi decidida.',
    }, { status: review.status === 'pending' ? 403 : 409 })
  }

  const next = statusAfter(action)
  const patch = action === 'cancel'
    ? { status: next, decided_at: new Date().toISOString() }
    : { status: next, reviewer_id: user.id, review_note: note, decided_at: new Date().toISOString() }
  // .eq('status','pending'): se outra pessoa decidiu no meio-tempo, ninguém sobrescreve.
  const { data: updated, error } = await admin.from('workspace_reviews')
    .update(patch).eq('id', id).eq('status', 'pending').select('id')
  if (error) {
    console.error('[reviews.decide]', error.message)
    return NextResponse.json({ error: 'Não foi possível salvar a decisão.' }, { status: 500 })
  }
  if (!updated?.length) return NextResponse.json({ error: 'Esta revisão já foi decidida.' }, { status: 409 })

  if (action === 'approve') await setGenerationReviewStatus(admin, review.kind, review.generationId, 'approved')
  if (action !== 'cancel') {
    await notifyReviewDecided(admin, ctx.ws, review.authorId, user.id, action === 'approve', note, req.nextUrl.origin)
  }
  return NextResponse.json({ ok: true, status: next })
}
