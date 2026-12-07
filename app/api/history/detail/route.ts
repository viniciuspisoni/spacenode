import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getRequestUser } from '@/lib/auth/request-user'
import { isInternalStaff } from '@/lib/auth/privileged'
import { edit3FlagOn } from '@/lib/edit3/access'
import { engineDisplayLabel, editV3DisplayPrompt, editV3QualityLabel } from '@/lib/history/generation-detail'
import { videoEngineLabel, upscaleProviderLabel } from '@/lib/renderLabels'
import { signRow } from '@/lib/storage/signed'

// Todas as colunas de URL de imagem possíveis nas 3 tabelas (render/edit/vista).
// signRow ignora as ausentes/null, então a mesma lista serve pros 3 kinds.
const URL_FIELDS = [
  'output_url', 'input_url', 'source_image_url', 'result_image_url',
  'mask_url', 'image_url', 'source_sketch_url', 'edit_mask_url',
] as const

// ── Detalhes da geração (Histórico) ────────────────────────────────────────────
//
// Retorna a linha da geração + autoria + contexto (workspace, pasta, space)
// para o painel "Detalhes da geração". Usa o admin client porque, em equipes,
// um membro pode abrir gerações de outro membro do MESMO workspace — situação
// que a RLS por user_id bloquearia. A autorização é feita aqui, explicitamente:
// dono da linha OU membro ativo do workspace da linha.
//
// Exposição em dois níveis (decisão de produto):
//   - usuário comum   → linha REDIGIDA no servidor: sem log bruto, sem
//     fal_request_id, sem endpoint de provider, sem prompt final proprietário,
//     sem uuids internos (user_id/workspace_id). O que sobra alimenta as labels
//     amigáveis do painel.
//   - admin/suporte   → linha completa (bloco "Diagnóstico técnico" na UI).
//     Ver lib/auth/privileged.ts.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Campos de renders.upscale_meta que o painel usa (normalizeRender em
// lib/history/generation-detail). Todo o resto é diagnóstico interno.
const UPSCALE_META_PUBLIC = [
  'ampliar3', 'tab', 'mode_id', 'scale', 'input_dimensions', 'output_dimensions',
  'output_format', 'source_kind', 'total_duration_ms',
] as const

const TABLE: Record<string, string> = {
  render: 'renders',
  edit:   'edits',
  vista:  'vistas',
}

// Remove da linha tudo que é interno da plataforma. Mantém o suficiente para o
// painel montar labels de produto (config_snapshot, upscale_meta sem steps,
// engine/quality/axis etc.).
function redactRowForUser(kind: string, row: Record<string, unknown>): Record<string, unknown> {
  const r: Record<string, unknown> = { ...row }

  delete r.generation_log
  delete r.fal_request_id
  delete r.user_id
  delete r.workspace_id
  // Mensagem crua de erro pode carregar endpoint/SDK/fragmentos internos; o
  // painel usa só o status. Admin vê no Diagnóstico técnico (linha completa).
  delete r.error_message

  if (kind === 'render') {
    // prompt = prompt final proprietário (buildFidelityPrompt); user_prompt é
    // o texto do usuário e permanece.
    delete r.prompt
    const um = r.upscale_meta as Record<string, unknown> | null | undefined
    if (um && typeof um === 'object') {
      // Lista do que o painel EXIBE, não do que esconder: o Ampliar 3.0 grava
      // endpoint, motor do fornecedor, tentativas e custo em US$ no mesmo
      // objeto (app/api/upscale3), e a lista de exclusão de antes (só `steps`)
      // deixava tudo isso chegar ao browser do usuário comum.
      const keep: Record<string, unknown> = {}
      for (const k of UPSCALE_META_PUBLIC) if (k in um) keep[k] = um[k]
      r.upscale_meta = keep
    }
    const cs = r.config_snapshot as Record<string, unknown> | null | undefined
    if (cs && typeof cs === 'object' && cs.render3 === true) {
      // Renderizar 3.0: a variante de prompt e as paletas extraídas são
      // internas; das amostras fica só a contagem (o painel não mostra fotos).
      r.config_snapshot = {
        render3: true,
        projectType: cs.projectType,
        light: cs.light,
        fixtures: cs.fixtures,
        sceneText: cs.sceneText,
        samples: Array.isArray(cs.samples) ? cs.samples.map(() => ({})) : [],
      }
    }
    // style de vídeo e de upscale legado carregam endpoint do provider; model
    // legado carrega o modelo. Traduz para label de produto — os helpers de
    // exibição aceitam a label no lugar do valor cru.
    const style = typeof r.style === 'string' ? r.style : null
    if (r.ambient === 'video' && style) {
      r.style = videoEngineLabel(style) ?? 'Vídeo'
    } else if (r.ambient === 'upscale' && style && !style.startsWith('upscale:')) {
      r.style = upscaleProviderLabel(style) ?? 'Alta definição'
    }
    if (typeof r.model === 'string') r.model = engineDisplayLabel(r.model)
  }

  if (kind === 'vista') {
    delete r.prompt                    // prompt final proprietário
    delete r.model                     // endpoint do provider
    delete r.provider
    delete r.preservation_check        // JSON interno do quality gate
    delete r.dna_verification_details  // JSON interno do verifyDna
    delete r.source_hash               // hash interno de provenance
  }

  if (kind === 'edit') {
    // edits.prompt é a instrução escrita pelo USUÁRIO — permanece.
    // engine guarda o endpoint do provider: entrega só a label de produto.
    r.engine = engineDisplayLabel(typeof r.engine === 'string' ? r.engine : null)
    // Campos técnicos do Editar V3 (edit_v3_jobs) — nunca p/ usuário comum.
    // Nas linhas do editor v1 eles nem existem (deletes são no-op).
    delete r.provider
    delete r.action_type
    delete r.preservation_mode
    delete r.intensity_mode
    delete r.charged
    delete r.in_mask_delta
    delete r.out_of_mask_delta
  }

  return r
}

// Editar V3 persiste em edit_v3_jobs com colunas próprias; o painel fala o
// vocabulário de `edits`. Mapeia o que o painel exibe e mantém os técnicos na
// linha — redactRowForUser decide o que o usuário comum vê (admin vê tudo).
function editV3RowToEditShape(j: Record<string, unknown>): Record<string, unknown> {
  return {
    id:               j.id,
    user_id:          j.user_id,
    // workspace_id precisa atravessar: é ele que a autorização abaixo consulta
    // pra liberar a edição de um colega. Sem isso, a aba Edições do histórico
    // de escritório lista o job do V3 e o painel devolve 404 ao abrir.
    workspace_id:     j.workspace_id,
    source_image_url: j.source_image_url,
    result_image_url: j.result_image_url,
    mask_url:         j.mask_url,
    prompt:           editV3DisplayPrompt(j),
    quality:          editV3QualityLabel(j.quality_mode),
    nodes_cost:       j.nodes_cost,
    engine:           j.model,          // cru aqui; a redação converte p/ label
    source_type:      null,
    source_id:        null,
    mask_coverage:    j.mask_coverage,
    reference_count:  j.reference_count,
    status:           j.status,
    created_at:       j.created_at,
    completed_at:     j.completed_at,
    // Técnicos (admin/Diagnóstico; redigidos p/ usuário comum):
    provider:          j.provider,
    fal_request_id:    j.request_id,
    error_message:     j.error_message,
    action_type:       j.action_type,
    preservation_mode: j.preservation_mode,
    intensity_mode:    j.intensity_mode,
    charged:           j.charged,
    in_mask_delta:     j.in_mask_delta,
    out_of_mask_delta: j.out_of_mask_delta,
  }
}

export async function GET(req: NextRequest) {
  // Cookie (browser) ou Bearer (plugin SketchUp).
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const kind = req.nextUrl.searchParams.get('kind') ?? ''
  const id   = req.nextUrl.searchParams.get('id') ?? ''

  const table = TABLE[kind]
  if (!table || !UUID_RE.test(id)) {
    return NextResponse.json({ error: 'Parâmetros inválidos' }, { status: 400 })
  }

  const admin = createAdminClient()

  const first = await admin.from(table).select('*').eq('id', id).maybeSingle()
  if (first.error) {
    console.error('[history/detail] erro ao buscar geração:', first.error)
    return NextResponse.json({ error: 'Erro ao carregar detalhes' }, { status: 500 })
  }
  let row = first.data
  // kind 'edit' cobre dois storages: `edits` (editor v1) e `edit_v3_jobs`
  // (Editar V3, padrão em produção). Id ausente na primeira → tenta a segunda,
  // já traduzida pro vocabulário do painel. edit_v3_jobs ganhou workspace_id na
  // migration 20260911140000, então a regra abaixo (dono OU colega de
  // workspace) vale igual para os dois; antes dela a coluna vem indefinida e o
  // job cai no caso "sem workspace_id" — só o dono acessa, como era.
  if (!row && kind === 'edit') {
    const v3 = await admin.from('edit_v3_jobs').select('*').eq('id', id).maybeSingle()
    if (v3.error) {
      console.error('[history/detail] erro ao buscar edit_v3_jobs:', v3.error)
      return NextResponse.json({ error: 'Erro ao carregar detalhes' }, { status: 500 })
    }
    if (v3.data) row = editV3RowToEditShape(v3.data as Record<string, unknown>)
  }
  if (!row) return NextResponse.json({ error: 'Geração não encontrada' }, { status: 404 })

  // ── Autorização: dono OU colega de workspace ─────────────────────────────────
  const isOwner = row.user_id === user.id
  if (!isOwner) {
    const workspaceId = (row as { workspace_id?: string | null }).workspace_id
    if (!workspaceId) {
      return NextResponse.json({ error: 'Geração não encontrada' }, { status: 404 })
    }
    const { data: membership } = await admin
      .from('workspace_members')
      .select('user_id')
      .eq('workspace_id', workspaceId)
      .eq('user_id', user.id)
      .eq('status', 'active')
      .maybeSingle()
    if (!membership) {
      return NextResponse.json({ error: 'Geração não encontrada' }, { status: 404 })
    }
  }

  // ── Contexto: autoria, workspace, pasta (renders) e space (vistas) ───────────
  const workspaceId = (row as { workspace_id?: string | null }).workspace_id ?? null
  const folderId    = kind === 'render' ? ((row as { folder_id?: string | null }).folder_id ?? null) : null
  const spaceId     = kind === 'vista'  ? ((row as { space_id?: string | null }).space_id ?? null)  : null

  const [privileged, authorRes, workspaceRes, folderRes, spaceRes] = await Promise.all([
    isInternalStaff(admin, user),
    row.user_id
      ? admin.from('profiles').select('id, full_name, email').eq('id', row.user_id).maybeSingle()
      : Promise.resolve({ data: null }),
    workspaceId
      ? admin.from('workspaces').select('id, name, type').eq('id', workspaceId).maybeSingle()
      : Promise.resolve({ data: null }),
    folderId
      ? admin.from('render_folders').select('id, name').eq('id', folderId).maybeSingle()
      : Promise.resolve({ data: null }),
    spaceId
      ? admin.from('spaces').select('id, name, dna').eq('id', spaceId).maybeSingle()
      : Promise.resolve({ data: null }),
  ])

  const authorRow    = authorRes.data as { id: string; full_name: string | null; email: string | null } | null
  const workspaceRow = workspaceRes.data as { id: string; name: string; type: string } | null
  const folderRow    = folderRes.data as { id: string; name: string } | null
  const spaceRow     = spaceRes.data  as { id: string; name: string; dna: unknown } | null

  // Assina as URLs de imagem da linha (após a redação). FAL passa direto;
  // Supabase-hosted vira signed URL. Cobre render/edit/vista com a mesma lista.
  const displayRow = privileged ? row : redactRowForUser(kind, row as Record<string, unknown>)
  const signedRow  = await signRow(admin, displayRow as Record<string, unknown>, URL_FIELDS)

  // Objetos de contexto SEM uuids internos: a UI usa apenas nome/email/labels
  // (author.id reintroduziria o user_id que a redação acabou de remover).
  return NextResponse.json({
    kind,
    // edit3: o botão Editar abre o Editar 3.0 (flag + equipe, o mesmo portão do canUseEdit3).
    viewer: { privileged, edit3: privileged && edit3FlagOn() },
    row: signedRow,
    author: authorRow
      ? { name: authorRow.full_name, email: authorRow.email }
      : null,
    workspace: workspaceRow ? { name: workspaceRow.name, type: workspaceRow.type } : null,
    folder: folderRow ? { name: folderRow.name } : null,
    space: spaceRow ? { name: spaceRow.name, hasDna: spaceRow.dna != null } : null,
  })
}
