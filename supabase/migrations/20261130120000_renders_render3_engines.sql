-- ─────────────────────────────────────────────────────────────
-- Renderizar 3.0: renders.engine aceita os dois motores MAI.
--
--   mai27flash → Padrão (MAI-Image-2.7 Flash, 2 opções por clique)
--   mai27      → Máxima (MAI-Image-2.7)
--
-- Só amplia a lista; nenhuma linha existente muda. A rota /api/render3 grava
-- com esses valores e, enquanto esta migration não for aplicada, o insert
-- falha e a imagem é entregue sem entrar no Histórico (ver a rota).
-- ─────────────────────────────────────────────────────────────

ALTER TABLE public.renders
  DROP CONSTRAINT IF EXISTS renders_engine_allowed;

ALTER TABLE public.renders
  ADD CONSTRAINT renders_engine_allowed
  CHECK (engine IN ('vega', 'quasar', 'pulsar', 'orion', 'mai27flash', 'mai27'));
