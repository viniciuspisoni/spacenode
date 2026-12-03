-- 20261204120000_asaas_monthly.sql
--
-- Fase 2 da troca do Stripe pelo Asaas (docs/ASAAS-MIGRACAO.md): o plano
-- MENSAL de quem assina agora sai pelo Asaas, no cartão, pelo checkout
-- recorrente. Quem já assina pelo Stripe continua lá.
--
-- Depende de 20261203120000_asaas_checkout.sql (Fase 1).
--
-- Nada aqui mexe em saldo. Quem credita continua sendo grant_plan_nodes
-- (source_input = 'asaas'), com a chave asaas:sub:<assinatura>:<dia do ciclo>;
-- quem retira num estorno é revoke_granted_plan_nodes; o prazo do saldo no fim
-- da assinatura é start_nodes_grace.
--
-- Tabelas só do servidor: RLS ligada e nenhuma policy, como as da Fase 1.

-- ── 1. Checkouts do mensal ────────────────────────────────────────────────
-- O mesmo asaas_checkouts da Fase 1, agora com o ciclo mensal. Duas colunas
-- novas para o checkout que TROCA uma assinatura (cartão ou plano novo, ou
-- reativação): qual assinatura ele substitui e o vencimento da 1ª cobrança.
ALTER TABLE public.asaas_checkouts
  DROP CONSTRAINT IF EXISTS asaas_checkouts_billing_cycle_check;
ALTER TABLE public.asaas_checkouts
  ADD CONSTRAINT asaas_checkouts_billing_cycle_check
  CHECK (billing_cycle IN ('annual', 'monthly'));

ALTER TABLE public.asaas_checkouts
  ADD COLUMN IF NOT EXISTS replaces_subscription_id text,
  ADD COLUMN IF NOT EXISTS first_due_date date;

-- ── 2. Assinaturas mensais ────────────────────────────────────────────────
-- Uma linha por assinatura do Asaas (o id é o sub_… de lá). O webhook cria a
-- linha quando a assinatura nasce do checkout (SUBSCRIPTION_CREATED ou a 1ª
-- cobrança, o que chegar antes) e a mantém a cada cobrança. O cron
-- annual-nodes encerra no fim do período e roda a régua de cobrança.
CREATE TABLE IF NOT EXISTS public.asaas_subscriptions (
  id                          text primary key,      -- sub_… do Asaas
  user_id                     uuid not null references public.profiles(id) on delete cascade,
  checkout_id                 text unique references public.asaas_checkouts(id),
  plan_id                     text not null,
  value_cents                 integer not null check (value_cents > 0),
  status                      text not null default 'pending'
                                check (status in ('pending', 'active', 'past_due', 'canceling',
                                                  'ended', 'replaced', 'refunded', 'chargeback')),
  -- Início da assinatura, herdado nas trocas de cartão ou de plano. É a data
  -- que a regra de nodes olha no fim (lib/asaas/nodes-rule.ts).
  started_at                  timestamptz,
  current_period_start        timestamptz,
  -- Até quando o plano está pago. Cancelada, a assinatura acaba aqui.
  current_period_end          timestamptz,
  -- Vencimento da 1ª cobrança (o checkout pode marcar uma data futura).
  next_due_date               date,
  last_paid_cycle             date,
  last_payment_id             text,
  -- Régua: a cobrança que falhou, desde quando e o link para pagar.
  past_due_since              timestamptz,
  past_due_cycle              date,
  past_due_payment_id         text,
  past_due_invoice_url        text,
  cancel_requested_at         timestamptz,
  cancel_reason               text check (cancel_reason in ('user', 'dunning', 'asaas', 'refund', 'chargeback', 'replaced')),
  replaces_subscription_id    text references public.asaas_subscriptions(id),
  replaced_by_subscription_id text,
  ended_at                    timestamptz,
  -- Só os 4 últimos dígitos e a bandeira, para a página da assinatura.
  card_last4                  text check (card_last4 is null or card_last4 ~ '^[0-9]{4}$'),
  card_brand                  text,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now()
);

CREATE INDEX IF NOT EXISTS idx_asaas_subscriptions_user_status
  ON public.asaas_subscriptions (user_id, status);
CREATE INDEX IF NOT EXISTS idx_asaas_subscriptions_live
  ON public.asaas_subscriptions (status, current_period_end)
  WHERE status IN ('pending', 'active', 'past_due', 'canceling');

-- Uma assinatura viva por conta. A troca de cartão ou de plano passa pela
-- substituição (a antiga vira 'replaced' quando a nova nasce), então duas
-- vivas ao mesmo tempo seria cobrança dupla.
CREATE UNIQUE INDEX IF NOT EXISTS uq_asaas_subscriptions_one_live
  ON public.asaas_subscriptions (user_id)
  WHERE status IN ('pending', 'active', 'past_due', 'canceling');

ALTER TABLE public.asaas_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.asaas_subscriptions FROM anon, authenticated;
GRANT  ALL ON public.asaas_subscriptions TO service_role;

-- ── 3. Rascunhos da régua de cobrança ─────────────────────────────────────
-- Mensagem a cliente nunca sai sozinha: a régua grava o rascunho aqui e o
-- dono decide em /admin/cobranca (enviar, marcar como enviado à mão ou
-- descartar). Um rascunho por assinatura, cobrança e etapa.
CREATE TABLE IF NOT EXISTS public.asaas_billing_notices (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles(id) on delete cascade,
  subscription_id text not null references public.asaas_subscriptions(id) on delete cascade,
  payment_id      text not null,
  step            text not null check (step in ('payment_failed', 'reminder', 'ended')),
  channel         text not null default 'email' check (channel in ('email')),
  recipient       text,
  subject         text not null,
  body            text not null,
  status          text not null default 'draft' check (status in ('draft', 'sent', 'discarded')),
  created_at      timestamptz not null default now(),
  decided_at      timestamptz,
  decided_by      uuid,
  UNIQUE (subscription_id, payment_id, step)
);

CREATE INDEX IF NOT EXISTS idx_asaas_billing_notices_drafts
  ON public.asaas_billing_notices (created_at DESC)
  WHERE status = 'draft';

ALTER TABLE public.asaas_billing_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.asaas_billing_notices FROM anon, authenticated;
GRANT  ALL ON public.asaas_billing_notices TO service_role;
