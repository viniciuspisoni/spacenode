-- Equipe — cota mensal de nodes por membro (diferencial do Studio).
--
-- O dono fixa um teto mensal por membro (workspace_members.monthly_node_cap).
-- NULL = sem teto. O dono do workspace nunca é limitado. O teto é checado no
-- único funil de cobrança, consume_workspace_nodes: estourou -> P0001 com a
-- mensagem 'member_quota_exceeded', sem debitar nada do saldo do dono.
--
-- "Uso no mês" = o mesmo que a tela Equipe mostra (renders + vistas + edits do
-- membro NESTE workspace), da virada do mês em America/Sao_Paulo. Vídeo entra
-- quando termina (a linha em renders nasce na conclusão), então um vídeo em
-- andamento ainda não pesa no teto. Vista que falhou não conta.
--
-- Aditivo e idempotente. Só service-role executa.

alter table public.workspace_members
  add column if not exists monthly_node_cap integer
  check (monthly_node_cap is null or monthly_node_cap >= 0);

create or replace function public.member_month_nodes(p_workspace uuid, p_user uuid)
returns integer
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce(sum(n), 0)::integer
  from (
    select nodes_charged as n from public.renders
      where workspace_id = p_workspace and user_id = p_user
        and created_at >= (date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo')
    union all
    select nodes_cost from public.vistas
      where workspace_id = p_workspace and user_id = p_user and status is distinct from 'failed'
        and created_at >= (date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo')
    union all
    select nodes_cost from public.edits
      where workspace_id = p_workspace and user_id = p_user
        and created_at >= (date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo')
  ) t;
$$;

revoke execute on function public.member_month_nodes(uuid, uuid) from public, anon, authenticated;
grant  execute on function public.member_month_nodes(uuid, uuid) to service_role;

-- Mesmo corpo do wrapper original (20260609000000_office_wallet.sql) + a checagem
-- da cota antes de debitar o dono.
create or replace function public.consume_workspace_nodes(user_id_input uuid, amount integer)
returns json
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_payer     uuid;
  v_workspace uuid;
  v_role      text;
  v_cap       integer;
begin
  select w.owner_id, m.workspace_id, m.role, m.monthly_node_cap
    into v_payer, v_workspace, v_role, v_cap
  from public.workspace_members m
  join public.workspaces w on w.id = m.workspace_id
  where m.user_id = user_id_input and m.status = 'active'
  limit 1;

  if v_payer is null then v_payer := user_id_input; end if;  -- fallback seguro

  if v_cap is not null and v_role <> 'owner'
     and public.member_month_nodes(v_workspace, user_id_input) + amount > v_cap then
    raise exception 'member_quota_exceeded' using errcode = 'P0001';
  end if;

  return public.consume_nodes_v2(v_payer, amount);
end;
$$;

revoke execute on function public.consume_workspace_nodes(uuid, integer) from public, anon, authenticated;
grant  execute on function public.consume_workspace_nodes(uuid, integer) to service_role;
