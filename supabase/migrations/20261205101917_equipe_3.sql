-- Equipe 3.0 — revisão e aprovação, estilos da equipe e consumo por mês.
--
-- Três peças, todas aditivas e idempotentes, todas só para o service-role
-- (as rotas /api/workspaces/* checam papel e workspace antes de ler ou gravar,
-- o mesmo desenho de workspace_invites):
--
--   1. workspace_reviews — o membro envia uma imagem para revisão; dono/admin
--      aprova ou pede ajuste com comentário. Uma linha por rodada; no máximo uma
--      rodada aberta por imagem. A aprovação também grava review_status =
--      'approved' na geração, que a view workspace_member_usage já conta.
--   2. workspace_styles — estilos do Renderizar 3.0 salvos pelo gestor (luz,
--      luminárias, motor e texto de cena). Um pode ser o padrão do escritório.
--      Os valores são validados no app (lib/equipe/styles.ts): o catálogo de
--      luz e de motores muda com o produto e não deve travar no banco.
--   3. workspace_usage_monthly — imagens e nodes por mês (fuso de Brasília),
--      pessoa e ferramenta, para a seção Consumo e o CSV do mês. Mesma base
--      de member_month_nodes (renders + vistas + edits do workspace).

-- ── 1. Revisões ─────────────────────────────────────────────────────────────
create table if not exists public.workspace_reviews (
  id              uuid        primary key default gen_random_uuid(),
  workspace_id    uuid        not null references public.workspaces(id) on delete cascade,
  generation_kind text        not null check (generation_kind in ('render', 'edit', 'vista')),
  generation_id   uuid        not null,
  -- Quem fez a imagem (o dono da linha em renders/edits/vistas).
  author_id       uuid        not null references public.profiles(id) on delete cascade,
  -- Quem pediu a revisão. NULL quando o gestor aprovou direto do mural.
  requested_by    uuid        references public.profiles(id) on delete set null,
  request_note    text        check (request_note is null or char_length(request_note) <= 500),
  status          text        not null default 'pending'
                              check (status in ('pending', 'approved', 'changes_requested', 'cancelled')),
  reviewer_id     uuid        references public.profiles(id) on delete set null,
  review_note     text        check (review_note is null or char_length(review_note) <= 500),
  created_at      timestamptz not null default now(),
  decided_at      timestamptz
);

-- Uma rodada aberta por imagem.
create unique index if not exists uq_workspace_reviews_open
  on public.workspace_reviews (generation_kind, generation_id)
  where status = 'pending';
create index if not exists idx_workspace_reviews_queue
  on public.workspace_reviews (workspace_id, status, created_at desc);
create index if not exists idx_workspace_reviews_author
  on public.workspace_reviews (author_id, created_at desc);
create index if not exists idx_workspace_reviews_generation
  on public.workspace_reviews (generation_kind, generation_id, created_at desc);

alter table public.workspace_reviews enable row level security;
revoke all on public.workspace_reviews from anon, authenticated;
grant all on public.workspace_reviews to service_role;

-- ── 2. Estilos da equipe ────────────────────────────────────────────────────
create table if not exists public.workspace_styles (
  id           uuid        primary key default gen_random_uuid(),
  workspace_id uuid        not null references public.workspaces(id) on delete cascade,
  name         text        not null check (char_length(name) between 1 and 60),
  light        text        not null default 'original' check (char_length(light) <= 30),
  fixtures     text        not null default 'preserve' check (char_length(fixtures) <= 30),
  -- Id do motor do Renderizar 3.0 (lib/render3/config). NULL = o padrão do app.
  engine       text        check (engine is null or char_length(engine) <= 30),
  scene_text   text        not null default '' check (char_length(scene_text) <= 500),
  is_default   boolean     not null default false,
  created_by   uuid        references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- Um padrão por escritório.
create unique index if not exists uq_workspace_styles_default
  on public.workspace_styles (workspace_id)
  where is_default;
create index if not exists idx_workspace_styles_workspace
  on public.workspace_styles (workspace_id, created_at);

alter table public.workspace_styles enable row level security;
revoke all on public.workspace_styles from anon, authenticated;
grant all on public.workspace_styles to service_role;

-- ── 3. Consumo por mês ──────────────────────────────────────────────────────
-- Ferramenta pelo mesmo critério de lib/retrospectiva.ts (toolOf) e de
-- lib/equipe/tools.ts: ambient 'upscale' = Ampliar, 'video' = Animar, os
-- ambients do Apresentar = Apresentar, o resto de renders = Renderizar.
create or replace view public.workspace_usage_monthly
with (security_invoker = true) as
with gen as (
  select r.workspace_id, r.user_id, r.created_at,
         case
           when r.ambient = 'upscale' then 'ampliar'
           when r.ambient = 'video'   then 'animar'
           when r.ambient ~ '^(planta humanizada|isométrica|prancha|moodboard)' then 'apresentar'
           else 'renderizar'
         end as tool,
         coalesce(r.nodes_charged, r.cost_credits, 0) as nodes
    from public.renders r
   where r.workspace_id is not null
     and not r.is_internal_test
     and r.status = 'completed'
  union all
  select e.workspace_id, e.user_id, e.created_at, 'editar', coalesce(e.nodes_cost, 0)
    from public.edits e
   where e.workspace_id is not null
  union all
  select v.workspace_id, v.user_id, v.created_at, 'spaces', coalesce(v.nodes_cost, 0)
    from public.vistas v
   where v.workspace_id is not null
     and v.status is distinct from 'failed'
)
select workspace_id,
       user_id,
       to_char(date_trunc('month', created_at at time zone 'America/Sao_Paulo'), 'YYYY-MM') as month,
       tool,
       count(*)::integer                    as images,
       coalesce(sum(nodes), 0)::integer     as nodes
  from gen
 group by 1, 2, 3, 4;

revoke all on public.workspace_usage_monthly from anon, authenticated;
grant select on public.workspace_usage_monthly to service_role;
