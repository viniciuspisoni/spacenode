-- ─────────────────────────────────────────────────────────────
-- Renderizar 3.0: renders.engine aceita os dois motores novos.
--
--   seedream55 → Antares 3.0 (Seedream 5.5)
--   nb21       → Altair 3.0 (Nano Banana 2.1)
--
-- Só amplia a lista; nenhuma linha existente muda. Enquanto esta migration
-- não for aplicada, o insert desses dois motores falha e a imagem é entregue
-- sem entrar no Histórico (ver app/api/render3/route.ts).
-- ─────────────────────────────────────────────────────────────

ALTER TABLE public.renders
  DROP CONSTRAINT IF EXISTS renders_engine_allowed;

ALTER TABLE public.renders
  ADD CONSTRAINT renders_engine_allowed
  CHECK (engine IN ('vega', 'quasar', 'pulsar', 'orion', 'mai27flash', 'mai27', 'seedream55', 'nb21'));
