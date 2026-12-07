-- ─────────────────────────────────────────────────────────────
-- Estorno do anual do Asaas: sai só o que o contrato deu (2026-12-03)
--
-- O estorno (ou chargeback) do anual pago pelo Asaas fazia o saldo do
-- plano INTEIRO vencer na hora. Isso levava junto o que a pessoa tinha
-- antes da compra. O caso que importa é o assinante do mensal que
-- acumulou nodes no Stripe, passa para o anual e pede o arrependimento
-- em 7 dias: ele perderia nodes que já tinha pago.
--
-- Regra nova (lib/asaas/webhook.ts, handleReversal):
--   1. saem do saldo os nodes que o contrato creditou — a soma dos grants
--      com a chave do contrato (asaas:annual:<checkout>:<mês>) —, até o
--      que houver de saldo. Nodes já gastos contam como sendo do contrato;
--   2. sem outra assinatura, start_nodes_grace com os 90 dias de sempre
--      para o que sobrou.
--
-- revoke_granted_plan_nodes faz o passo 1 de forma atômica e idempotente:
--   • lock da linha do perfil, como grant_plan_nodes;
--   • saldo vencido expira antes (expire_plan_nodes_for_user), para não
--     retirar de um saldo que já não existe;
--   • a retirada é uma linha 'adjustment' com delta negativo e a chave
--     revoke_key em stripe_event_id. O índice único (kind, stripe_event_id)
--     faz a reentrega sair sem retirar de novo. Retirada de 0 também grava
--     a linha, para marcar que o estorno já passou por aqui.
-- ─────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.revoke_granted_plan_nodes(
  user_id_input    UUID,
  grant_key_prefix TEXT,
  revoke_key       TEXT,
  source_input     TEXT DEFAULT 'asaas'
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  current_credits INTEGER;
  expired_amount  INTEGER := 0;
  granted         INTEGER := 0;
  revoked         INTEGER := 0;
  ledger_id       UUID;
  new_balance     INTEGER;
BEGIN
  -- Prefixo curto demais casaria chaves de outros contratos (ou do Stripe).
  IF grant_key_prefix IS NULL OR length(grant_key_prefix) < 16 THEN
    RAISE EXCEPTION 'Invalid grant_key_prefix: %', grant_key_prefix
      USING ERRCODE = '22023';
  END IF;

  IF revoke_key IS NULL OR revoke_key = '' THEN
    RAISE EXCEPTION 'revoke_key is required'
      USING ERRCODE = '22023';
  END IF;

  SELECT credits INTO current_credits
    FROM public.profiles
   WHERE id = user_id_input
     FOR UPDATE;

  IF current_credits IS NULL THEN
    RAISE EXCEPTION 'User not found: %', user_id_input
      USING ERRCODE = 'P0002';
  END IF;

  expired_amount  := public.expire_plan_nodes_for_user(user_id_input);
  current_credits := current_credits - expired_amount;

  -- left() em vez de LIKE: o prefixo é dado, não padrão.
  SELECT COALESCE(SUM(delta), 0) INTO granted
    FROM public.node_ledger
   WHERE user_id = user_id_input
     AND kind IN ('grant_plan', 'grant_renewal')
     AND left(stripe_event_id, length(grant_key_prefix)) = grant_key_prefix;

  revoked := GREATEST(0, LEAST(granted, current_credits));

  INSERT INTO public.node_ledger (user_id, delta, kind, source, stripe_event_id)
  VALUES (user_id_input, -revoked, 'adjustment', source_input, revoke_key)
  ON CONFLICT DO NOTHING
  RETURNING id INTO ledger_id;

  IF ledger_id IS NULL THEN
    RETURN json_build_object(
      'success', TRUE,
      'applied', FALSE,
      'revoked', 0,
      'granted', granted,
      'expired', expired_amount,
      'balance', current_credits
    );
  END IF;

  new_balance := current_credits - revoked;

  UPDATE public.profiles
     SET credits = new_balance
   WHERE id = user_id_input;

  UPDATE public.node_ledger
     SET balance_after = new_balance
   WHERE id = ledger_id;

  RETURN json_build_object(
    'success', TRUE,
    'applied', TRUE,
    'revoked', revoked,
    'granted', granted,
    'expired', expired_amount,
    'balance', new_balance
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.revoke_granted_plan_nodes(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.revoke_granted_plan_nodes(uuid, text, text, text) TO service_role;
