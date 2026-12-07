-- 20261203120000_asaas_checkout.sql
--
-- Fase 1 da troca do Stripe pelo Asaas (docs/ASAAS-MIGRACAO.md): packs de
-- nodes e anual, no Pix ou no cartão em até 12x, pelo checkout hospedado do
-- Asaas. O mensal continua no Stripe.
--
-- Nada aqui mexe em saldo. Quem credita continua sendo grant_plan_nodes
-- (source_input = 'asaas') e add_lumen_pack, com chaves de idempotência
-- prefixadas por "asaas:". O node_ledger já aceita qualquer texto em
-- `source` e a chave fica em `stripe_event_id` (nome histórico da coluna).
--
-- Tabelas só do servidor: RLS ligada e nenhuma policy. O billing lê com
-- service_role, como já faz com profiles e lumen_packs.

-- ── 1. Cliente do Asaas no profile ────────────────────────────────────────
-- Gravado pelo webhook na primeira compra paga. Nas próximas, o checkout já
-- abre com o cliente (nome, CPF/CNPJ e endereço que ele digitou da primeira
-- vez). Não é editável pelo browser: a trava de 20261118160000 revogou o
-- UPDATE de tabela, e coluna nova não ganha GRANT.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS asaas_customer_id text;

CREATE INDEX IF NOT EXISTS idx_profiles_asaas_customer_id
  ON public.profiles (asaas_customer_id)
  WHERE asaas_customer_id IS NOT NULL;

-- ── 2. Checkouts criados pela SpaceNode ───────────────────────────────────
-- Uma linha por checkout. É ela que liga a cobrança ao usuário: o Asaas
-- devolve o id do checkout em `payment.checkoutSession`, e o
-- `externalReference` vem vazio nas parcelas (testado no sandbox).
CREATE TABLE IF NOT EXISTS public.asaas_checkouts (
  id               text primary key,          -- id do checkout no Asaas
  user_id          uuid not null references public.profiles(id) on delete cascade,
  product_type     text not null check (product_type in ('plan', 'extra')),
  plan_id          text,
  billing_cycle    text check (billing_cycle in ('annual')),
  pack_size        integer check (pack_size in (500, 1500, 4000)),
  value_cents      integer not null check (value_cents > 0),
  max_installments integer not null default 1 check (max_installments between 1 and 12),
  status           text not null default 'pending'
                     check (status in ('pending', 'paid', 'expired', 'canceled', 'refunded', 'chargeback')),
  link             text,
  -- Mesmo formato do metadata do Stripe (lib/analytics/stripe-metadata.ts):
  -- o webhook não tem o request do visitante, e sem isto a venda nasce sem
  -- origem no funil.
  attribution      jsonb not null default '{}'::jsonb,
  payment_id       text,                      -- primeira cobrança paga
  installment_id   text,                      -- parcelamento, quando houver
  customer_id      text,                      -- cliente que o Asaas criou
  created_at       timestamptz not null default now(),
  paid_at          timestamptz,
  updated_at       timestamptz not null default now(),
  CHECK (
    (product_type = 'plan'  AND plan_id IS NOT NULL AND billing_cycle IS NOT NULL AND pack_size IS NULL) OR
    (product_type = 'extra' AND pack_size IS NOT NULL AND plan_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_asaas_checkouts_user_created
  ON public.asaas_checkouts (user_id, created_at DESC);

ALTER TABLE public.asaas_checkouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.asaas_checkouts FROM anon, authenticated;
GRANT  ALL ON public.asaas_checkouts TO service_role;

-- ── 3. Contratos anuais ───────────────────────────────────────────────────
-- Um por checkout de plano pago. O webhook cria e credita o 1º mês; o cron
-- annual-nodes credita os meses 2 a 12 (chave asaas:annual:<checkout>:<mês>)
-- e encerra o contrato no fim, abrindo a janela de 90 dias do saldo.
CREATE TABLE IF NOT EXISTS public.asaas_contracts (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references public.profiles(id) on delete cascade,
  checkout_id       text not null unique references public.asaas_checkouts(id),
  plan_id           text not null,
  installment_id    text,
  installment_count integer not null default 1 check (installment_count between 1 and 12),
  value_cents       integer not null check (value_cents > 0),
  starts_at         timestamptz not null,
  ends_at           timestamptz not null,
  status            text not null default 'active'
                      check (status in ('active', 'ended', 'refunded', 'chargeback')),
  ended_at          timestamptz,
  created_at        timestamptz not null default now(),
  CHECK (ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_asaas_contracts_user_status
  ON public.asaas_contracts (user_id, status);
CREATE INDEX IF NOT EXISTS idx_asaas_contracts_active
  ON public.asaas_contracts (ends_at)
  WHERE status = 'active';

ALTER TABLE public.asaas_contracts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.asaas_contracts FROM anon, authenticated;
GRANT  ALL ON public.asaas_contracts TO service_role;

-- ── 4. Eventos do webhook ─────────────────────────────────────────────────
-- O Asaas entrega "pelo menos uma vez": o id do evento é a primeira trava.
-- `processed_at` nulo = chegou mas falhou no meio; a reentrega processa de
-- novo, e as RPCs de crédito seguram a duplicata. Guarda só um resumo, nunca
-- o payload inteiro (ele traz o token do cartão).
CREATE TABLE IF NOT EXISTS public.asaas_webhook_events (
  id           text primary key,              -- evt_... do Asaas
  event        text not null,
  payment_id   text,
  checkout_id  text,
  summary      jsonb not null default '{}'::jsonb,
  received_at  timestamptz not null default now(),
  processed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_asaas_webhook_events_payment
  ON public.asaas_webhook_events (payment_id)
  WHERE payment_id IS NOT NULL;

ALTER TABLE public.asaas_webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.asaas_webhook_events FROM anon, authenticated;
GRANT  ALL ON public.asaas_webhook_events TO service_role;
