-- Access goes through authenticated, workspace-scoped server routes.
create table public.nodi_revision_views (
  id uuid primary key default gen_random_uuid(),
  proof_id uuid references public.nodi_revision_views(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  creator uuid not null references auth.users(id),
  shared boolean not null,
  render_id uuid not null references public.renders(id) on delete cascade,
  label text not null,
  source_url text not null,
  brief text not null,
  change_text text not null,
  preserve_text text not null,
  points jsonb not null default '[]',
  status text not null default 'draft' check (status in ('draft','running','failed','review','approved','returned')),
  executor uuid references auth.users(id),
  assigned_to uuid references auth.users(id),
  attempt_id uuid,
  started_at timestamptz,
  version integer not null default 0,
  job_id uuid,
  result_url text,
  report text,
  nodes integer not null default 0,
  approved_by uuid references auth.users(id),
  decision_at timestamptz,
  created_at timestamptz not null default now(),
  unique(proof_id, render_id)
);
create index nodi_revision_workspace on public.nodi_revision_views (workspace_id,created_at desc);
alter table public.nodi_revision_views enable row level security;
revoke all on public.nodi_revision_views from public, anon, authenticated;
grant select,insert,update on public.nodi_revision_views to service_role;
-- Each execution retains its editor job for usage/cost reconciliation, including failed retries.
create table public.nodi_revision_attempts (
  id uuid primary key,
  view_id uuid not null references public.nodi_revision_views(id) on delete cascade,
  version integer not null, status text not null, result_url text, nodes integer default 0,
  report text, approved_by uuid, decision_at timestamptz,
  executor uuid not null references auth.users(id),
  job_id uuid,
  created_at timestamptz not null default now()
);
alter table public.nodi_revision_attempts enable row level security;
revoke all on public.nodi_revision_attempts from public, anon, authenticated;
grant select,insert,update on public.nodi_revision_attempts to service_role;

-- Persist the lock and its attempt, or the decision and its audit, in the same transaction.
create function public.nodi_revision_audit_attempt() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.attempt_id is null then return new; end if;
  if new.attempt_id is distinct from old.attempt_id then
    insert into public.nodi_revision_attempts (id,view_id,version,executor,status)
      values(new.attempt_id,new.id,new.version,new.executor,new.status);
  else
    update public.nodi_revision_attempts set status=new.status, job_id=new.job_id,
      result_url=new.result_url, nodes=new.nodes, report=new.report,
      approved_by=new.approved_by, decision_at=new.decision_at where id=new.attempt_id;
  end if;
  return new;
end $$;
revoke all on function public.nodi_revision_audit_attempt() from public;
create trigger nodi_revision_audit after update on public.nodi_revision_views
for each row execute function public.nodi_revision_audit_attempt();

-- Planning can precede creation of the proof. Pair revision_id with actor when reconciling.
create table public.nodi_revision_usage (
  id uuid primary key default gen_random_uuid(), revision_id uuid not null, actor uuid not null,
  stage text not null, attempt_id uuid, provider text not null, endpoint text not null,
  request_id text, cost_event_id uuid, status text not null,
  input_tokens integer, output_tokens integer, estimated_usd numeric, real_usd numeric,
  created_at timestamptz not null default now()
);
create index nodi_revision_usage_by_view on public.nodi_revision_usage(revision_id, actor);
alter table public.nodi_revision_usage enable row level security;
revoke all on public.nodi_revision_usage from public, anon, authenticated;
grant select,insert,update on public.nodi_revision_usage to service_role;

-- Invoice-backed values and estimates stay separate. Exclude unrelated/abandoned drafts.
create view public.nodi_revision_costs with (security_invoker=true) as
select coalesce(v.proof_id,v.id) as revision_id, u.stage,
       count(*) as calls,
       sum(coalesce(u.real_usd,e.real_usd)) as confirmed_usd,
       sum(coalesce(u.estimated_usd,e.estimated_usd)) as estimated_usd,
       count(*) filter(where coalesce(u.real_usd,e.real_usd) is null) as unsettled_calls,
       sum(u.input_tokens) as input_tokens, sum(u.output_tokens) as output_tokens
from public.nodi_revision_usage u
join public.nodi_revision_views v on v.id=u.revision_id
left join public.nodi_revision_attempts a on a.id=u.attempt_id and a.view_id=v.id
left join public.api_cost_events e on e.id=u.cost_event_id
where (u.stage='plan' and v.creator=u.actor) or a.executor=u.actor
group by coalesce(v.proof_id,v.id),u.stage;
revoke all on public.nodi_revision_costs from public,anon,authenticated;
grant select on public.nodi_revision_costs to service_role;
