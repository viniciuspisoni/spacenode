-- Fichas de feedback do grupo beta (08/12/2026).
--
-- Duas fichas: a geral (uma vez: usabilidade e o que falta) e o check-in do
-- projeto (toda semana ou a cada quinze dias, durante e depois das imagens de um
-- projeto). Todas as tabelas são só do service-role: o app passa sempre pelas
-- rotas, que checam quem vê as fichas (pessoa ou equipe ativa, ou staff) e quem
-- ativa (staff, em /admin/beta). Aditiva e idempotente.
--
--   1. beta_testers — pessoas ativadas uma a uma. revoked_at desativa sem apagar.
--   2. beta_teams   — equipes (workspaces) ativadas: todo membro ativo vê as
--      fichas, inclusive quem entrar depois. Cada equipe tem o seu ritmo.
--   3. beta_feedback — uma linha por envio. As perguntas e a validação vivem no
--      app (lib/beta-feedback/forms); form diz qual ficha, form_version qual
--      versão dela a pessoa viu.

begin;

-- ── 1. Pessoas ──────────────────────────────────────────────────────────────
create table if not exists public.beta_testers (
  user_id       uuid        primary key references auth.users(id) on delete cascade,
  -- Ritmo do check-in do projeto: o convite volta depois de tantos dias.
  cadence_days  smallint    not null default 14 check (cadence_days in (7, 14)),
  note          text        check (note is null or char_length(note) <= 200),
  invited_by    uuid        references auth.users(id) on delete set null,
  invited_at    timestamptz not null default now(),
  revoked_at    timestamptz
);

create index if not exists idx_beta_testers_active
  on public.beta_testers (invited_at desc)
  where revoked_at is null;

alter table public.beta_testers enable row level security;
revoke all on public.beta_testers from public, anon, authenticated;
grant select, insert, update, delete on public.beta_testers to service_role;

comment on table public.beta_testers is
  'Grupo beta, por pessoa: quem vê as fichas em /app/feedback. Ativado pelo staff em /admin/beta; revoked_at desativa sem apagar.';

-- ── 2. Equipes ──────────────────────────────────────────────────────────────
create table if not exists public.beta_teams (
  workspace_id  uuid        primary key references public.workspaces(id) on delete cascade,
  cadence_days  smallint    not null default 14 check (cadence_days in (7, 14)),
  note          text        check (note is null or char_length(note) <= 200),
  invited_by    uuid        references auth.users(id) on delete set null,
  invited_at    timestamptz not null default now(),
  revoked_at    timestamptz
);

create index if not exists idx_beta_teams_active
  on public.beta_teams (invited_at desc)
  where revoked_at is null;

alter table public.beta_teams enable row level security;
revoke all on public.beta_teams from public, anon, authenticated;
grant select, insert, update, delete on public.beta_teams to service_role;

comment on table public.beta_teams is
  'Grupo beta, por equipe: todo membro ativo do workspace vê as fichas. cadence_days = ritmo do check-in do projeto.';

-- ── 3. Respostas ────────────────────────────────────────────────────────────
create table if not exists public.beta_feedback (
  id            uuid        primary key default gen_random_uuid(),
  user_id       uuid        not null references auth.users(id) on delete cascade,
  form          text        not null default 'geral' check (form in ('geral', 'projeto')),
  form_version  smallint    not null check (form_version > 0),
  answers       jsonb       not null check (jsonb_typeof(answers) = 'object'),
  -- Retrato no envio (plano, imagens geradas e, no check-in, imagens da pasta
  -- no período), calculado pela rota.
  context       jsonb       not null default '{}'::jsonb check (jsonb_typeof(context) = 'object'),
  -- Equipe ativada pela qual a pessoa respondeu (null = ativada sozinha).
  workspace_id  uuid        references public.workspaces(id) on delete set null,
  -- Check-in: a pasta do Histórico do projeto (null = nome digitado).
  folder_id     uuid        references public.render_folders(id) on delete set null,
  -- Envio de quem é da equipe SpaceNode (teste da ficha): fora dos números do painel.
  internal      boolean     not null default false,
  created_at    timestamptz not null default now()
);

create index if not exists idx_beta_feedback_created
  on public.beta_feedback (form, created_at desc);
create index if not exists idx_beta_feedback_user
  on public.beta_feedback (user_id, form, created_at desc);
create index if not exists idx_beta_feedback_workspace
  on public.beta_feedback (workspace_id, created_at desc)
  where workspace_id is not null;

alter table public.beta_feedback enable row level security;
revoke all on public.beta_feedback from public, anon, authenticated;
grant select, insert, update, delete on public.beta_feedback to service_role;

comment on table public.beta_feedback is
  'Respostas das fichas beta. Gravadas só pela rota /api/beta/feedback, que valida contra lib/beta-feedback/forms.';

commit;
