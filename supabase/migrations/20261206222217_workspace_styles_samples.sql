-- Equipe 3.0 · materiais nos estilos da equipe.
--
-- Cada estilo guarda uma pequena biblioteca de amostras do escritório: foto +
-- nome, [{ "url": "...", "name": "..." }], no máximo 6 (MAX_STYLE_MATERIALS em
-- lib/equipe/styles). As fotos ficam no bucket space-mestres, na pasta de quem
-- montou o estilo (área render-material); a rota do Renderizar 3.0 aceita essas
-- URLs para quem é da equipe.
--
-- Aditivo e idempotente: estilos que já existem ficam com a lista vazia. A
-- tabela continua só service-role (RLS ligado, sem policy).

alter table public.workspace_styles
  add column if not exists samples jsonb not null default '[]'::jsonb;

alter table public.workspace_styles
  drop constraint if exists workspace_styles_samples_check;

alter table public.workspace_styles
  add constraint workspace_styles_samples_check
  check (
    case when jsonb_typeof(samples) = 'array'
      then jsonb_array_length(samples) <= 6
      else false
    end
  );
