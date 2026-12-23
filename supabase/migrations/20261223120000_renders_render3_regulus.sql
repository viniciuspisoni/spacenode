-- ─────────────────────────────────────────────────────────────
-- Renderizar 3.0: renders.engine aceita o Quasar 3.5.
--
--   nb3 → Quasar 3.5 (Nano Banana 3), no lugar do Quasar 3.0 no seletor
--         quando RENDER3_QUASAR35_ENABLED=1 (lib/render3/access.ts)
--
-- Só amplia a lista; nenhuma linha existente muda. Aplicar ANTES de ligar a
-- chave: sem ela, o insert do Quasar 3.5 falha e a imagem é entregue sem
-- entrar no Histórico (ver app/api/render3/route.ts).
-- ─────────────────────────────────────────────────────────────

ALTER TABLE public.renders
  DROP CONSTRAINT IF EXISTS renders_engine_allowed;

ALTER TABLE public.renders
  ADD CONSTRAINT renders_engine_allowed
  CHECK (engine IN ('vega', 'quasar', 'pulsar', 'orion', 'mai27flash', 'mai27', 'seedream55', 'nb21', 'nb3', 'nbpro'));
