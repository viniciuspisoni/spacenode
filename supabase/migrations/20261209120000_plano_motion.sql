-- ─────────────────────────────────────────────────────────────
-- Plano Motion (2026-12-09)
--
-- Quarto plano da vitrine, para produção audiovisual: R$ 999/mês,
-- 8.000 nodes (anual R$ 8.991). Decisão do dono em 09/12/2026. O
-- catálogo mora em lib/plans.ts; a vitrine só mostra o plano com
-- NEXT_PUBLIC_MOTION_PLAN_ENABLED=1.
--
-- Três mudanças, todas aditivas:
--   1. profiles.plan aceita 'motion'.
--   2. O prêmio de indicação do Motion é 1.600 nodes (20% dos nodes do
--      plano, a mesma razão do Studio), então lumen_packs.pack_size
--      passa a aceitar 1600.
--   3. grant_referral_nodes ganha o 'motion' nos dois lugares em que
--      lista planos. O resto da função é o que está em produção desde
--      20261203190000_nodes_regra_assinatura (md5 a7a824c4… em 09/12).
--
-- Aplicar ANTES de ligar a flag: sem o passo 1, a primeira assinatura
-- do Motion falha ao gravar profiles.plan. Para desfazer, rodar de novo
-- os blocos com as listas antigas (sem 'motion' e sem 1600) — só depois
-- de conferir que nenhuma linha usa esses valores.
-- ─────────────────────────────────────────────────────────────

-- ── 1. profiles.plan ─────────────────────────────────────────
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_plan_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_plan_check
  CHECK (plan IN ('free', 'starter', 'essence', 'pro', 'studio', 'motion', 'office'));

-- ── 2. tamanho do pacote do prêmio ───────────────────────────
ALTER TABLE public.lumen_packs
  DROP CONSTRAINT IF EXISTS lumen_packs_pack_size_check;

ALTER TABLE public.lumen_packs
  ADD CONSTRAINT lumen_packs_pack_size_check
  CHECK (pack_size IN (200, 400, 500, 800, 1500, 1600, 4000));

-- ── 3. grant_referral_nodes com o Motion ─────────────────────
CREATE OR REPLACE FUNCTION public.grant_referral_nodes(
  referred_user_id_input uuid,
  invoice_id_input text,
  plan_input text,
  expires_at_input timestamptz DEFAULT 'infinity'::timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
declare
  referrer       uuid;
  override_nodes integer;
  reward         integer;
  inserted_id    uuid;
  reward_expiry  timestamptz := coalesce(expires_at_input, 'infinity'::timestamptz);
begin
  if invoice_id_input is null or invoice_id_input = '' then
    raise exception 'Invoice ID required' using errcode = '22023';
  end if;

  if reward_expiry <= now() then
    raise exception 'expires_at must be in the future: %', reward_expiry
      using errcode = '22023';
  end if;

  reward := case plan_input
    when 'essence' then 200
    when 'pro' then 400
    when 'studio' then 800
    when 'motion' then 1600
    else 0
  end;
  select r.referrer_user_id, r.reward_override_nodes
    into referrer, override_nodes
    from public.referrals as r
    where r.referred_user_id = referred_user_id_input;
  if override_nodes = 200
    and plan_input in ('starter', 'essence', 'pro', 'studio', 'motion', 'office') then
    reward := 200;
  end if;
  if reward = 0 then
    return jsonb_build_object('applied', false, 'reason', 'ineligible_plan');
  end if;
  if referrer is null then
    return jsonb_build_object('applied', false, 'reason', 'no_referral');
  end if;

  insert into public.lumen_packs (
    user_id, pack_size, nodes_initial, nodes_remaining, status,
    expires_at, source_type, source_invoice_id, referred_user_id
  ) values (
    referrer, reward, reward, reward, 'active',
    reward_expiry, 'referral', invoice_id_input, referred_user_id_input
  ) on conflict do nothing returning id into inserted_id;

  return jsonb_build_object('applied', inserted_id is not null, 'reward',
    case when inserted_id is not null then reward else 0 end);
end;
$function$;

REVOKE EXECUTE ON FUNCTION public.grant_referral_nodes(uuid, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.grant_referral_nodes(uuid, text, text, timestamptz) TO service_role;
