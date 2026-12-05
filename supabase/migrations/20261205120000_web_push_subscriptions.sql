-- Web Push: uma linha por navegador/aparelho que aceitou receber avisos
-- (vídeo do Animar pronto, Ampliar em 4K/8K pronto). Ver lib/push/*.
--
-- NÃO APLICADA. Aplicar só com aprovação do dono, antes de ligar
-- WEB_PUSH_ENABLED=1 (sem a tabela, a rota de inscrição responde erro e o
-- envio só registra a falha no log; nada quebra no Animar nem no Ampliar).
--
-- O endpoint é único: ele identifica o NAVEGADOR, não a pessoa. Se outra conta
-- entrar no mesmo navegador e ativar os avisos, a linha passa para ela (a rota
-- faz upsert pelo endpoint com o service_role). Assim ninguém recebe aviso de
-- trabalho de outra conta num computador compartilhado do escritório.
--
-- Escrita só pelo servidor (service_role, em app/api/push/subscription). O
-- browser lê e apaga as próprias linhas; não insere nem altera.
--
-- ROLLBACK: DROP TABLE public.web_push_subscriptions;

create table if not exists public.web_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint web_push_subscriptions_endpoint_key unique (endpoint),
  constraint web_push_subscriptions_endpoint_https
    check (endpoint like 'https://%' and char_length(endpoint) <= 2048),
  constraint web_push_subscriptions_keys_len
    check (char_length(p256dh) between 80 and 100 and char_length(auth) between 16 and 32),
  constraint web_push_subscriptions_user_agent_len
    check (user_agent is null or char_length(user_agent) <= 300)
);

create index if not exists web_push_subscriptions_user_idx
  on public.web_push_subscriptions (user_id, updated_at desc);

alter table public.web_push_subscriptions enable row level security;

drop policy if exists web_push_subscriptions_select_own on public.web_push_subscriptions;
create policy web_push_subscriptions_select_own on public.web_push_subscriptions
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists web_push_subscriptions_delete_own on public.web_push_subscriptions;
create policy web_push_subscriptions_delete_own on public.web_push_subscriptions
  for delete to authenticated using ((select auth.uid()) = user_id);

-- A Data API pode trazer grants largos por padrão em projetos Supabase: fecha
-- tudo e abre só o necessário.
revoke all on public.web_push_subscriptions from anon, authenticated;
grant select, delete on public.web_push_subscriptions to authenticated;
grant select, insert, update, delete on public.web_push_subscriptions to service_role;
