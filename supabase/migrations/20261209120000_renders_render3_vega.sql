-- ─────────────────────────────────────────────────────────────
-- Renderizar 3.0: renders.engine aceita o Vega 3.0.
--
--   nbpro → Vega 3.0 (Nano Banana Pro, o mesmo gerador do Vega clássico,
--           no pipeline do 3.0: leitura, prompt, amostras e exposição)
--
-- Valor próprio, e não 'vega', para o Histórico separar o 3.0 do clássico:
-- a grade não carrega config_snapshot (lib/history/card-labels.ts).
--
-- Só amplia a lista; nenhuma linha existente muda. Enquanto esta migration
-- não for aplicada, o insert do Vega 3.0 falha e a imagem é entregue sem
-- entrar no Histórico (ver app/api/render3/route.ts).
-- ─────────────────────────────────────────────────────────────

ALTER TABLE public.renders
  DROP CONSTRAINT IF EXISTS renders_engine_allowed;

ALTER TABLE public.renders
  ADD CONSTRAINT renders_engine_allowed
  CHECK (engine IN ('vega', 'quasar', 'pulsar', 'orion', 'mai27flash', 'mai27', 'seedream55', 'nb21', 'nbpro'));
