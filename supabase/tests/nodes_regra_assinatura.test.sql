-- Regra de nodes de dezembro/2026 — verificação contra um Postgres de verdade.
--
-- COMO RODAR (banco com o schema de produção e a migration
-- 20261203190000_nodes_regra_assinatura.sql aplicada — um branch do Supabase
-- ou o projeto spacenode-dev, NUNCA produção):
--
--     psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/nodes_regra_assinatura.test.sql
--
-- Tudo roda em UMA transação que termina em ROLLBACK: nada persiste. A
-- varredura do cron (expire_stale_plan_nodes) toca outras contas dentro da
-- transação antes de desfazer tudo — por isso, nunca em produção.
--
-- O que é verificado aqui é o lado SQL da regra. O lado TypeScript (que prazo
-- vai para start_nodes_grace, quando um pacote ganha validade, o estorno do
-- anual) está em tests/nodes-rollover.test.ts e tests/asaas.test.ts.

\set ON_ERROR_STOP on

BEGIN;

CREATE FUNCTION pg_temp.assert_eq(got anyelement, want anyelement, label text)
RETURNS VOID LANGUAGE plpgsql AS $ASSERT$
BEGIN
  IF got IS DISTINCT FROM want THEN
    RAISE EXCEPTION 'FALHOU [%]: obtido=%, esperado=%', label, got, want;
  END IF;
  RAISE NOTICE '  ok · % (%)', label, got;
END;
$ASSERT$;

CREATE FUNCTION pg_temp.assert_true(got boolean, label text)
RETURNS VOID LANGUAGE plpgsql AS $ASSERT$
BEGIN
  IF got IS NOT TRUE THEN
    RAISE EXCEPTION 'FALHOU [%]: esperado TRUE, obtido %', label, got;
  END IF;
  RAISE NOTICE '  ok · %', label;
END;
$ASSERT$;

-- profiles exige uma linha em auth.users; criamos as duas pontas.
CREATE FUNCTION pg_temp.mk_user(tag text) RETURNS UUID
LANGUAGE plpgsql AS $MK$
DECLARE uid UUID := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, email, instance_id, aud, role)
  VALUES (uid, 'regra-' || tag || '-' || uid || '@test.local',
          '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');
  INSERT INTO public.profiles (id, email, credits, plan)
  VALUES (uid, 'regra-' || tag || '-' || uid || '@test.local', 0, 'free')
  ON CONFLICT (id) DO UPDATE SET credits = 0, plan = 'free', nodes_expire_at = NULL;
  RETURN uid;
END;
$MK$;

DO $TESTS$
DECLARE
  u      UUID;
  ex     UUID;
  gone   UUID;
  novo   UUID;
  legado UUID;
  volta  UUID;
  dep    UUID;
  quem   UUID;
  indic  UUID;
  pid    UUID;
  pid2   UUID;
  r      JSON;
  j      JSONB;
  got    INTEGER;
  ts     TIMESTAMPTZ;
  raised BOOLEAN;
BEGIN
  -- ── 1. Chamada antiga (3 parâmetros): pacote sem validade, como hoje ──
  u   := pg_temp.mk_user('pack');
  pid := public.add_lumen_pack(u, 500, 'test:pack:antigo:' || u);
  SELECT expires_at INTO ts FROM public.lumen_packs WHERE id = pid;
  PERFORM pg_temp.assert_eq(ts, 'infinity'::timestamptz, '1: sem o 4º parâmetro o pacote não vence');

  -- ── 2. Pacote comprado depois da vigência: 12 meses ──
  pid2 := public.add_lumen_pack(u, 1500, 'test:pack:12m:' || u, NOW() + INTERVAL '12 months');
  SELECT expires_at INTO ts FROM public.lumen_packs WHERE id = pid2;
  PERFORM pg_temp.assert_eq(ts, NOW() + INTERVAL '12 months', '2: pacote novo vence em 12 meses');

  -- ── 3. Reentrega: mesmo pacote, validade da primeira entrega ──
  PERFORM pg_temp.assert_eq(
    public.add_lumen_pack(u, 1500, 'test:pack:12m:' || u, NOW() + INTERVAL '24 months'),
    pid2, '3: reentrega devolve o mesmo pacote');
  SELECT expires_at INTO ts FROM public.lumen_packs WHERE id = pid2;
  PERFORM pg_temp.assert_eq(ts, NOW() + INTERVAL '12 months', '3: reentrega não mexe na validade');
  SELECT COUNT(*)::INTEGER INTO got FROM public.lumen_packs WHERE user_id = u;
  PERFORM pg_temp.assert_eq(got, 2, '3: nenhum pacote a mais');

  -- ── 4. Pacote que já nasce vencido é recusado ──
  raised := FALSE;
  BEGIN
    PERFORM public.add_lumen_pack(u, 500, 'test:pack:vencido:' || u, NOW() - INTERVAL '1 day');
  EXCEPTION WHEN invalid_parameter_value THEN raised := TRUE;
  END;
  PERFORM pg_temp.assert_true(raised, '4: validade no passado vira erro 22023');

  -- ── 5. Sem assinatura, o pacote paga a geração ──
  -- Ex-assinante da regra nova: o prazo do plano é o próprio fim, que já
  -- passou. Os 300 do plano não valem mais; os pacotes valem.
  ex := pg_temp.mk_user('ex');
  UPDATE public.profiles
     SET credits = 300, nodes_expire_at = NOW() - INTERVAL '1 minute'
   WHERE id = ex;
  SELECT plan_balance INTO got FROM public.user_node_balance WHERE user_id = ex;
  PERFORM pg_temp.assert_eq(got, 0, '5: a tela já não mostra o saldo do plano vencido');
  PERFORM public.add_lumen_pack(ex, 500, 'test:ex:antigo:' || ex);
  PERFORM public.add_lumen_pack(ex, 500, 'test:ex:novo:' || ex, NOW() + INTERVAL '12 months');
  SELECT lumen_balance INTO got FROM public.user_node_balance WHERE user_id = ex;
  PERFORM pg_temp.assert_eq(got, 1000, '5: os dois pacotes aparecem');

  r := public.consume_nodes_v2(ex, 120);
  PERFORM pg_temp.assert_eq((r->>'from_plan')::INTEGER,   0,   '5: nada saiu do plano vencido');
  PERFORM pg_temp.assert_eq((r->>'from_lumens')::INTEGER, 120, '5: a geração saiu dos pacotes');
  SELECT nodes_remaining INTO got FROM public.lumen_packs WHERE stripe_session_id = 'test:ex:novo:' || ex;
  PERFORM pg_temp.assert_eq(got, 380, '5: pagou primeiro o pacote que vence antes');
  SELECT nodes_remaining INTO got FROM public.lumen_packs WHERE stripe_session_id = 'test:ex:antigo:' || ex;
  PERFORM pg_temp.assert_eq(got, 500, '5: o pacote sem validade ficou intacto');
  SELECT credits INTO got FROM public.profiles WHERE id = ex;
  PERFORM pg_temp.assert_eq(got, 0, '5: o consumo zerou o saldo do plano vencido');
  SELECT COUNT(*)::INTEGER INTO got FROM public.node_ledger WHERE user_id = ex AND kind = 'expiry';
  PERFORM pg_temp.assert_eq(got, 1, '5: a expiração foi registrada no livro-razão');

  -- ── 6. Pacote vencido não paga nada ──
  gone := pg_temp.mk_user('vencido');
  pid  := public.add_lumen_pack(gone, 500, 'test:vencido:' || gone, NOW() + INTERVAL '1 day');
  UPDATE public.lumen_packs SET expires_at = NOW() - INTERVAL '1 day' WHERE id = pid;  -- o ano passou
  raised := FALSE;
  BEGIN
    PERFORM public.consume_nodes_v2(gone, 10);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN raised := TRUE;
  END;
  PERFORM pg_temp.assert_true(raised, '6: pacote vencido não paga geração (saldo insuficiente)');
  SELECT lumen_balance INTO got FROM public.user_node_balance WHERE user_id = gone;
  PERFORM pg_temp.assert_eq(got, 0, '6: a tela não mostra pacote vencido');

  -- ── 7. Fim de assinatura da regra nova: prazo = fim ──
  novo := pg_temp.mk_user('novo');
  r := public.grant_plan_nodes(novo, 800, 'essence', 'grant_plan', 'test:sub:novo:' || novo);
  PERFORM pg_temp.assert_eq((r->>'balance')::INTEGER, 800, '7: assinou, 800 nodes');
  r := public.start_nodes_grace(novo, NOW());
  PERFORM pg_temp.assert_eq((SELECT plan FROM public.profiles WHERE id = novo), 'free', '7: plano volta ao free');
  SELECT plan_balance INTO got FROM public.user_node_balance WHERE user_id = novo;
  PERFORM pg_temp.assert_eq(got, 0, '7: saldo do plano some na hora');
  raised := FALSE;
  BEGIN
    PERFORM public.consume_nodes_v2(novo, 10);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN raised := TRUE;
  END;
  PERFORM pg_temp.assert_true(raised, '7: e não paga mais geração');
  PERFORM public.expire_stale_plan_nodes(1000);
  SELECT credits INTO got FROM public.profiles WHERE id = novo;
  PERFORM pg_temp.assert_eq(got, 0, '7: a varredura do cron zera o saldo');

  -- ── 8. Regra de setembro: 90 dias depois do fim, ainda gastável ──
  legado := pg_temp.mk_user('legado');
  PERFORM public.grant_plan_nodes(legado, 400, 'starter', 'grant_plan', 'test:sub:legado:' || legado);
  PERFORM public.start_nodes_grace(legado, NOW() + INTERVAL '90 days');
  r := public.consume_nodes_v2(legado, 50);
  PERFORM pg_temp.assert_eq((r->>'from_plan')::INTEGER, 50, '8: assinante antigo segue gastando por 90 dias');
  PERFORM public.expire_stale_plan_nodes(1000);
  SELECT credits INTO got FROM public.profiles WHERE id = legado;
  PERFORM pg_temp.assert_eq(got, 350, '8: a varredura não toca quem está no prazo');

  -- ── 9. Reassinar depois do fim (regra nova) não ressuscita o saldo antigo ──
  volta := pg_temp.mk_user('volta');
  PERFORM public.grant_plan_nodes(volta, 800, 'essence', 'grant_plan', 'test:sub:volta1:' || volta);
  PERFORM public.start_nodes_grace(volta, NOW());
  r := public.grant_plan_nodes(volta, 800, 'essence', 'grant_plan', 'test:sub:volta2:' || volta);
  PERFORM pg_temp.assert_eq((r->>'expired')::INTEGER, 800, '9: o saldo da assinatura que acabou expira antes');
  PERFORM pg_temp.assert_eq((r->>'balance')::INTEGER, 800, '9: só a assinatura nova conta');
  SELECT nodes_expire_at INTO ts FROM public.profiles WHERE id = volta;
  PERFORM pg_temp.assert_eq(ts, NULL::timestamptz, '9: assinatura ativa de novo, saldo sem prazo');

  -- ── 10. Geração que falha devolve ao pacote quando o plano venceu ──
  -- ex: pacote novo com 380/500, pacote antigo 500/500, plano vencido.
  PERFORM public.refund_nodes(ex, 50);
  SELECT nodes_remaining INTO got FROM public.lumen_packs WHERE stripe_session_id = 'test:ex:novo:' || ex;
  PERFORM pg_temp.assert_eq(got, 430, '10: o estorno voltou ao pacote que pagou');
  SELECT credits INTO got FROM public.profiles WHERE id = ex;
  PERFORM pg_temp.assert_eq(got, 0, '10: nada caiu no plano vencido');
  PERFORM public.refund_nodes(ex, 100);
  SELECT nodes_remaining INTO got FROM public.lumen_packs WHERE stripe_session_id = 'test:ex:novo:' || ex;
  PERFORM pg_temp.assert_eq(got, 500, '10: nenhum pacote passa do tamanho original');
  SELECT nodes_remaining INTO got FROM public.lumen_packs WHERE stripe_session_id = 'test:ex:antigo:' || ex;
  PERFORM pg_temp.assert_eq(got, 500, '10: o pacote cheio não recebe nada');
  SELECT credits INTO got FROM public.profiles WHERE id = ex;
  PERFORM pg_temp.assert_eq(got, 30, '10: o que não coube vai para o saldo, como antes');

  -- Pacote esgotado volta a ativo.
  dep := pg_temp.mk_user('esgotado');
  UPDATE public.profiles SET nodes_expire_at = NOW() - INTERVAL '1 day' WHERE id = dep;
  PERFORM public.add_lumen_pack(dep, 500, 'test:dep:' || dep, NOW() + INTERVAL '12 months');
  PERFORM public.consume_nodes_v2(dep, 500);
  PERFORM pg_temp.assert_eq(
    (SELECT status FROM public.lumen_packs WHERE stripe_session_id = 'test:dep:' || dep), 'depleted',
    '10: o pacote esgotou');
  PERFORM public.refund_nodes(dep, 200);
  PERFORM pg_temp.assert_eq(
    (SELECT status || ':' || nodes_remaining FROM public.lumen_packs WHERE stripe_session_id = 'test:dep:' || dep),
    'active:200', '10: o estorno reativa o pacote esgotado');

  -- ── 11. Com o plano em dia, o estorno vai para o saldo, como sempre ──
  PERFORM public.refund_nodes(legado, 50);
  SELECT credits INTO got FROM public.profiles WHERE id = legado;
  PERFORM pg_temp.assert_eq(got, 400, '11: plano no prazo recebe o estorno');

  -- ── 12. Indicação: 12 meses, sem validade e o prêmio fixo de 200 ──
  quem  := pg_temp.mk_user('indicou');
  indic := pg_temp.mk_user('indicado');
  INSERT INTO public.referrals (referred_user_id, referrer_user_id, code)
  VALUES (indic, quem, quem::text);

  j := public.grant_referral_nodes(indic, 'test:inv1:' || indic, 'pro', NOW() + INTERVAL '12 months');
  PERFORM pg_temp.assert_eq((j->>'reward')::INTEGER, 400, '12: prêmio do Pro');
  SELECT expires_at INTO ts FROM public.lumen_packs WHERE source_invoice_id = 'test:inv1:' || indic;
  PERFORM pg_temp.assert_eq(ts, NOW() + INTERVAL '12 months', '12: prêmio com validade de 12 meses');

  j := public.grant_referral_nodes(indic, 'test:inv1:' || indic, 'pro', NOW() + INTERVAL '12 months');
  PERFORM pg_temp.assert_eq((j->>'applied')::BOOLEAN, FALSE, '12: reentrega da mesma fatura não paga de novo');

  j := public.grant_referral_nodes(indic, 'test:inv2:' || indic, 'essence');
  SELECT expires_at INTO ts FROM public.lumen_packs WHERE source_invoice_id = 'test:inv2:' || indic;
  PERFORM pg_temp.assert_eq(ts, 'infinity'::timestamptz, '12: sem o 4º parâmetro o prêmio não vence');

  UPDATE public.referrals SET reward_override_nodes = 200 WHERE referred_user_id = indic;
  j := public.grant_referral_nodes(indic, 'test:inv3:' || indic, 'starter');
  PERFORM pg_temp.assert_eq((j->>'reward')::INTEGER, 200, '12: o prêmio fixo de 200 de produção continua');

  -- ── 13. Estrutura ──
  SELECT COUNT(*)::INTEGER INTO got FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'asaas_contracts'
     AND column_name = 'reversal_nodes_expire_at';
  PERFORM pg_temp.assert_eq(got, 1, '13: asaas_contracts tem o prazo do estorno');

  SELECT COUNT(*)::INTEGER INTO got FROM pg_proc
   WHERE proname = 'add_lumen_pack' AND pronamespace = 'public'::regnamespace;
  PERFORM pg_temp.assert_eq(got, 1, '13: uma add_lumen_pack só (sem sobrecarga ambígua)');
  SELECT COUNT(*)::INTEGER INTO got FROM pg_proc
   WHERE proname = 'grant_referral_nodes' AND pronamespace = 'public'::regnamespace;
  PERFORM pg_temp.assert_eq(got, 1, '13: uma grant_referral_nodes só');

  -- ── 14. Só o service_role executa ──
  PERFORM pg_temp.assert_eq(has_function_privilege('authenticated', 'public.add_lumen_pack(uuid,integer,text,timestamptz)', 'EXECUTE'), FALSE, '14: add_lumen_pack fechada');
  PERFORM pg_temp.assert_eq(has_function_privilege('anon', 'public.add_lumen_pack(uuid,integer,text,timestamptz)', 'EXECUTE'), FALSE, '14: add_lumen_pack fechada (anon)');
  PERFORM pg_temp.assert_eq(has_function_privilege('authenticated', 'public.grant_referral_nodes(uuid,text,text,timestamptz)', 'EXECUTE'), FALSE, '14: grant_referral_nodes fechada');
  PERFORM pg_temp.assert_eq(has_function_privilege('authenticated', 'public.refund_nodes(uuid,integer)', 'EXECUTE'), FALSE, '14: refund_nodes fechada');
  PERFORM pg_temp.assert_eq(has_function_privilege('service_role', 'public.add_lumen_pack(uuid,integer,text,timestamptz)', 'EXECUTE'), TRUE, '14: service_role usa add_lumen_pack');

  RAISE NOTICE 'TODOS OS TESTES PASSARAM';
END;
$TESTS$;

ROLLBACK;
