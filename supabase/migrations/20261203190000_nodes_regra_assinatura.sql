-- ─────────────────────────────────────────────────────────────
-- Regra de nodes de dezembro/2026 (decidida pelo dono em 03/12/2026)
--
-- O saldo do PLANO não precisa de SQL novo. O fim da assinatura já chama
-- start_nodes_grace com um prazo, e quem decide o prazo é o TypeScript
-- (lib/billing/nodes.ts, planNodesDeadline), pela data de início da
-- assinatura que acabou:
--   • começou antes da vigência: 90 dias depois do fim (regra de setembro);
--   • começou depois: o próprio fim — o saldo do plano expira com ela.
-- A expiração em si é a de sempre (expire_plan_nodes_for_user, o cron e a
-- checagem preguiçosa em consume_nodes_v2 / grant_plan_nodes).
--
-- Esta migration cuida do resto:
--   1. add_lumen_pack ganha o 4º parâmetro expires_at_input (padrão
--      'infinity'). Pacotes comprados a partir da vigência vencem 12 meses
--      depois da compra; a data vem do TypeScript (extraNodesExpiry), que é
--      onde mora a data de vigência — uma constante só. Os pacotes já
--      comprados NÃO mudam: seguem com expires_at = 'infinity'.
--   2. grant_referral_nodes ganha o mesmo parâmetro, para o prêmio de
--      indicação seguir a validade dos pacotes (proposta ao dono). O corpo é
--      o de PRODUÇÃO, com o reward_override_nodes da migration
--      20261007183423_manual_referral_200_node_override.sql — aplicada em
--      produção, mas que só existe na branch
--      codex/legacy-referral-200-nodes-20261007. A coluna entra aqui com
--      IF NOT EXISTS para o repositório voltar a descrever o banco.
--   3. asaas_contracts.reversal_nodes_expire_at: o prazo que o saldo da
--      pessoa tinha antes de comprar o anual. Um estorno devolve a ele.
--   4. refund_nodes: o estorno de uma geração que falhou volta para os
--      pacotes quando o saldo do plano já venceu. Sem isso, quem usa pacote
--      sem assinatura perderia os nodes de toda geração que falha — eles
--      cairiam num saldo de plano vencido e sumiriam na varredura seguinte.
--
-- Compatível com o código que está no ar: chamadas com os 3 parâmetros de
-- sempre gravam 'infinity', exatamente como hoje. O código novo só manda o
-- 4º parâmetro a partir da vigência — então esta migration tem de estar
-- aplicada ANTES da data de vigência, e pode entrar antes do deploy.
--
-- consume_nodes_v2 NÃO muda: já filtra expires_at > NOW(), consome primeiro
-- o pacote que vence antes (ORDER BY expires_at, purchased_at) e não olha
-- plano nem assinatura para gastar pacote.
-- ─────────────────────────────────────────────────────────────

-- ── 1. add_lumen_pack com validade ────────────────────────────
--
-- A troca de assinatura pede DROP: um CREATE OR REPLACE com um parâmetro a
-- mais criaria uma SEGUNDA função, e uma chamada com 3 parâmetros ficaria
-- ambígua entre as duas. A migration roda numa transação só, então nenhuma
-- chamada enxerga o meio do caminho.

DROP FUNCTION IF EXISTS public.add_lumen_pack(uuid, integer, text);

CREATE OR REPLACE FUNCTION public.add_lumen_pack(
  user_id_input           UUID,
  pack_size_input         INTEGER,
  stripe_session_id_input TEXT,
  expires_at_input        TIMESTAMPTZ DEFAULT 'infinity'
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  existing_id UUID;
  new_pack_id UUID;
  pack_expiry TIMESTAMPTZ := COALESCE(expires_at_input, 'infinity'::timestamptz);
BEGIN
  IF pack_size_input NOT IN (500, 1500, 4000) THEN
    RAISE EXCEPTION 'Invalid pack size: %', pack_size_input
      USING ERRCODE = '22023';
  END IF;

  IF stripe_session_id_input IS NULL OR length(stripe_session_id_input) = 0 THEN
    RAISE EXCEPTION 'stripe_session_id is required for idempotency'
      USING ERRCODE = '22023';
  END IF;

  -- Pacote que já nasce vencido é bug de quem chamou, não uma compra.
  IF pack_expiry <= NOW() THEN
    RAISE EXCEPTION 'expires_at must be in the future: %', pack_expiry
      USING ERRCODE = '22023';
  END IF;

  -- Idempotência: se já existe pack com esse session_id, retorna o existente.
  -- A validade é a da PRIMEIRA entrega; reentrega não mexe nela.
  SELECT id INTO existing_id
    FROM public.lumen_packs
   WHERE stripe_session_id = stripe_session_id_input;

  IF existing_id IS NOT NULL THEN
    RETURN existing_id;
  END IF;

  INSERT INTO public.lumen_packs (
    user_id, pack_size, nodes_initial, nodes_remaining,
    stripe_session_id, expires_at
  ) VALUES (
    user_id_input,
    pack_size_input,
    pack_size_input,
    pack_size_input,
    stripe_session_id_input,
    pack_expiry
  )
  RETURNING id INTO new_pack_id;

  RETURN new_pack_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.add_lumen_pack(uuid, integer, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.add_lumen_pack(uuid, integer, text, timestamptz) TO service_role;

-- ── 2. grant_referral_nodes com validade ──────────────────────

ALTER TABLE public.referrals
  ADD COLUMN IF NOT EXISTS reward_override_nodes INTEGER
    CHECK (reward_override_nodes = 200);

DROP FUNCTION IF EXISTS public.grant_referral_nodes(uuid, text, text);

CREATE OR REPLACE FUNCTION public.grant_referral_nodes(
  referred_user_id_input uuid,
  invoice_id_input       text,
  plan_input             text,
  expires_at_input       timestamptz DEFAULT 'infinity'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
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
    else 0
  end;
  select r.referrer_user_id, r.reward_override_nodes
    into referrer, override_nodes
    from public.referrals as r
    where r.referred_user_id = referred_user_id_input;
  if override_nodes = 200
    and plan_input in ('starter', 'essence', 'pro', 'studio', 'office') then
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
$$;

REVOKE EXECUTE ON FUNCTION public.grant_referral_nodes(uuid, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.grant_referral_nodes(uuid, text, text, timestamptz) TO service_role;

-- ── 3. Prazo do saldo num estorno do anual ────────────────────

ALTER TABLE public.asaas_contracts
  ADD COLUMN IF NOT EXISTS reversal_nodes_expire_at TIMESTAMPTZ;

COMMENT ON COLUMN public.asaas_contracts.reversal_nodes_expire_at IS
  'Prazo do saldo do plano antes desta compra. Gravado na criação do contrato '
  '(prazo de um cancelamento anterior) ou pelo webhook do Stripe quando o mensal '
  'acaba durante o anual. Num estorno sem outra assinatura, o saldo que sobra volta '
  'a este prazo. NULL = a pessoa não tinha prazo correndo: vale a data de início '
  'do contrato (lib/asaas/webhook.ts, reversalNodesDeadline).';

-- ── 4. refund_nodes: devolve aos pacotes se o plano venceu ────
--
-- Antes: credits = credits + amount, sempre. Com o saldo do plano vencido
-- (nodes_expire_at no passado), esse crédito expirava na varredura seguinte —
-- e o débito daquela geração tinha saído dos pacotes, porque um saldo vencido
-- não paga nada em consume_nodes_v2.
--
-- Agora, com o plano vencido, o valor volta aos pacotes na ordem INVERSA do
-- consumo (o que vence mais tarde primeiro), até o tamanho original de cada
-- um; um pacote esgotado volta a 'active'. O que não couber (não havia
-- pacote, ou a geração tinha saído do plano antes de ele vencer) vai para
-- credits como antes. Com o plano em dia, nada muda.

CREATE OR REPLACE FUNCTION public.refund_nodes(
  user_id_input UUID,
  amount        INTEGER
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  plan_expired BOOLEAN;
  remaining    INTEGER := amount;
  pack_row     RECORD;
  put_back     INTEGER;
BEGIN
  IF amount IS NULL OR amount <= 0 THEN
    RETURN;
  END IF;

  SELECT (nodes_expire_at IS NOT NULL AND nodes_expire_at <= NOW())
    INTO plan_expired
    FROM public.profiles
   WHERE id = user_id_input
     FOR UPDATE;

  IF plan_expired THEN
    FOR pack_row IN
      SELECT id, nodes_initial - nodes_remaining AS gap
        FROM public.lumen_packs
       WHERE user_id = user_id_input
         AND status IN ('active', 'depleted')
         AND expires_at > NOW()
         AND nodes_remaining < nodes_initial
       ORDER BY expires_at DESC, purchased_at DESC
         FOR UPDATE
    LOOP
      EXIT WHEN remaining = 0;
      put_back := LEAST(pack_row.gap, remaining);
      UPDATE public.lumen_packs
         SET nodes_remaining = nodes_remaining + put_back,
             status          = 'active'
       WHERE id = pack_row.id;
      remaining := remaining - put_back;
    END LOOP;
  END IF;

  IF remaining > 0 THEN
    UPDATE public.profiles
       SET credits = credits + remaining
     WHERE id = user_id_input;
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.refund_nodes(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.refund_nodes(uuid, integer) TO service_role;
