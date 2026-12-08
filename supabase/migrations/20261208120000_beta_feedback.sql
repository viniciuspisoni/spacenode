-- Ficha de feedback do grupo beta (08/12/2026).
--
-- Duas tabelas, ambas só para o service-role: o app passa sempre pelas rotas,
-- que checam quem pode ver a ficha (beta_testers ativo ou staff interno) e quem
-- pode ativar pessoas (staff, em /admin/beta). Aditiva e idempotente.
--
--   1. beta_testers — quem o dono ativou. Desativar = revoked_at preenchido; a
--      linha fica, para o histórico de quem participou de cada rodada.
--   2. beta_feedback — uma linha por envio da ficha. Pode haver mais de uma por
--      pessoa (uma por rodada). As perguntas e a validação vivem no app
--      (lib/beta-feedback/form.ts); form_version diz qual ficha a pessoa viu.

begin;

create table if not exists public.beta_testers (
  user_id     uuid        primary key references auth.users(id) on delete cascade,
  note        text        check (note is null or char_length(note) <= 200),
  invited_by  uuid        references auth.users(id) on delete set null,
  invited_at  timestamptz not null default now(),
  revoked_at  timestamptz
);

create index if not exists idx_beta_testers_active
  on public.beta_testers (invited_at desc)
  where revoked_at is null;

alter table public.beta_testers enable row level security;
revoke all on public.beta_testers from public, anon, authenticated;
grant select, insert, update, delete on public.beta_testers to service_role;

comment on table public.beta_testers is
  'Grupo beta: quem vê a ficha /app/feedback. Ativado pelo staff em /admin/beta; revoked_at desativa sem apagar.';

create table if not exists public.beta_feedback (
  id            uuid        primary key default gen_random_uuid(),
  user_id       uuid        not null references auth.users(id) on delete cascade,
  form_version  smallint    not null check (form_version > 0),
  answers       jsonb       not null check (jsonb_typeof(answers) = 'object'),
  -- Retrato da conta no envio (plano, imagens geradas), calculado pela rota.
  context       jsonb       not null default '{}'::jsonb check (jsonb_typeof(context) = 'object'),
  -- Envio de quem é da equipe SpaceNode (teste da ficha): fora dos números do painel.
  internal      boolean     not null default false,
  created_at    timestamptz not null default now()
);

create index if not exists idx_beta_feedback_created
  on public.beta_feedback (created_at desc);
create index if not exists idx_beta_feedback_user
  on public.beta_feedback (user_id, created_at desc);

alter table public.beta_feedback enable row level security;
revoke all on public.beta_feedback from public, anon, authenticated;
grant select, insert, update, delete on public.beta_feedback to service_role;

comment on table public.beta_feedback is
  'Respostas da ficha beta. Gravadas só pela rota /api/beta/feedback, que valida contra lib/beta-feedback/form.ts.';

commit;
