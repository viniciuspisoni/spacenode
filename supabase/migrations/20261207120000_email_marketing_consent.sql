-- Consentimento para novidades e ofertas por e-mail (07/12/2026).
--
-- A Política de Privacidade (cláusula de comunicações) diz que novidades e
-- ofertas dependem de consentimento. Até aqui só existia o de WhatsApp
-- (customer_contacts, que exige telefone para qualquer escolha). A escolha de
-- e-mail fica numa tabela própria: não depende de telefone e muda por caminhos
-- próprios (cadastro, Conta, Dashboard e o link de descadastro).
--
-- Sem linha = a pessoa nunca escolheu = NÃO recebe. Nada é inferido para as
-- contas existentes: elas são perguntadas uma vez no Dashboard.
--
-- email_preference_events é a prova do consentimento: cada mudança grava a
-- escolha, a versão do texto aceito (lib/email/consent.ts) e de onde veio, na
-- mesma transação, por trigger. Só o servidor (service_role) grava; a conta
-- logada lê as próprias linhas.
--
-- Aplicar ANTES de publicar o código: sem a tabela, o app esconde a escolha de
-- e-mail (a leitura falha e as telas tratam como indisponível).
begin;

create schema if not exists spacenode_contacts;
revoke all on schema spacenode_contacts from public, anon, authenticated;
grant usage on schema spacenode_contacts to service_role;

create table public.email_preferences (
  user_id          uuid primary key references auth.users(id) on delete cascade,
  marketing_opt_in boolean not null default false,
  notice_version   text not null,
  source           text not null check (source in ('signup', 'account', 'dashboard', 'unsubscribe_link')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
alter table public.email_preferences enable row level security;
revoke all on public.email_preferences from public, anon, authenticated;
grant select on public.email_preferences to authenticated;
grant select, insert, update, delete on public.email_preferences to service_role;
create policy own_email_preferences_read on public.email_preferences for select to authenticated
  using ((select auth.uid()) = user_id);

create table public.email_preference_events (
  id               bigint generated always as identity primary key,
  user_id          uuid not null references auth.users(id) on delete cascade,
  marketing_opt_in boolean not null,
  notice_version   text not null,
  source           text not null,
  occurred_at      timestamptz not null default now()
);
create index email_preference_events_user_time on public.email_preference_events(user_id, occurred_at);
alter table public.email_preference_events enable row level security;
revoke all on public.email_preference_events from public, anon, authenticated;
grant select on public.email_preference_events to authenticated;
grant select, insert, delete on public.email_preference_events to service_role;
grant usage, select on sequence public.email_preference_events_id_seq to service_role;
create policy own_email_preference_events_read on public.email_preference_events for select to authenticated
  using ((select auth.uid()) = user_id);

-- Datas sempre do banco: o servidor não consegue antedatar uma escolha.
create function spacenode_contacts.stamp_email_preference() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_at := now();
  else
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;

-- Uma linha no histórico por mudança de escolha ou de texto aceito. Gravar a
-- mesma escolha de novo (ex.: descadastrar quem já saiu) não cria evento.
create function spacenode_contacts.audit_email_preference() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'UPDATE'
    and new.marketing_opt_in = old.marketing_opt_in
    and new.notice_version = old.notice_version then
    return new;
  end if;
  insert into public.email_preference_events (user_id, marketing_opt_in, notice_version, source)
  values (new.user_id, new.marketing_opt_in, new.notice_version, new.source);
  return new;
end;
$$;

revoke all on function spacenode_contacts.stamp_email_preference() from public, anon, authenticated;
revoke all on function spacenode_contacts.audit_email_preference() from public, anon, authenticated;
grant execute on function spacenode_contacts.stamp_email_preference() to service_role;
grant execute on function spacenode_contacts.audit_email_preference() to service_role;

create trigger stamp_email_preference before insert or update on public.email_preferences
for each row execute function spacenode_contacts.stamp_email_preference();
create trigger audit_email_preference after insert or update on public.email_preferences
for each row execute function spacenode_contacts.audit_email_preference();

comment on table public.email_preferences is
  'Escolha de novidades e ofertas por e-mail. Sem linha = nunca escolheu = não recebe.';
comment on table public.email_preference_events is
  'Histórico da escolha de e-mail (prova de consentimento). notice_version aponta para lib/email/consent.ts.';

commit;
