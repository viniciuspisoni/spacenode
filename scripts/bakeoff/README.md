# Bake-off de motores — SpaceNode 3.5

Harness de avaliação da spec `claude/SpaceNode_Motores_3.5_BakeOff_Spec_Dez2026.md`
(Project SPACENODE). Roda os casos reais do banco em sete motores, mede com as
réguas de produção e monta a avaliação cega.

**Gasta dinheiro de verdade nos fornecedores.** Teto rígido de US$ 80 somando
todas as rodadas; o script para ao atingir.

## Rodar

Na raiz do projeto, com o `.env.local`:

```bash
npx tsx scripts/bakeoff/run.ts --smoke --dry-run   # confere casos, chaves e custo; não gera nada
npx tsx scripts/bakeoff/run.ts --smoke             # fumaça: 2 casos × 2 motores × 1 seed (~US$ 0,50)
npx tsx scripts/bakeoff/run.ts --probe             # 1 caso nos outros 5 motores (~US$ 0,60)
npx tsx scripts/bakeoff/run.ts                     # completa: 28 × 7 × 2 (~US$ 47)
```

`run.ts` mede (`score.ts`) e monta o relatório (`report.ts`) no fim. Os dois
também rodam sozinhos:

```bash
npx tsx scripts/bakeoff/score.ts --run=smoke [--force] [--no-audit]
npx tsx scripts/bakeoff/score.ts --input=print.jpg --output=render.png   # par avulso
npx tsx scripts/bakeoff/report.ts --run=smoke
```

A execução é retomável: o que já gerou não é refeito. `--retry-failed` tenta
de novo só o que falhou. Opções completas no cabeçalho de `run.ts`.

## O que sai

Tudo em `bakeoff-output/` (no `.gitignore` — imagens de cliente, prompts e
custos não sobem para o git):

| Caminho | O que é |
|---|---|
| `ledger.json` | livro de custo de todas as rodadas (é ele que segura o teto) |
| `cases/<id>/` | print, amostras de material e dados do caso |
| `<rodada>/gen/<caso>/<motor>/s<seed>/` | `out.png`, `result.json`, `score.json`, `prompt.txt` |
| `<rodada>/summary.csv` | números por motor |
| `<rodada>/report.html` | avaliação cega (abre no navegador, sem servidor) |
| `<rodada>/votes.csv` | modelo dos votos; a página exporta o preenchido |
| `<rodada>/pairs-key.json` | gabarito A/B de cada par — **não abrir antes de votar** |

Os CSV usam ponto e vírgula e vírgula decimal (Excel em pt-BR).

## Regras de segurança (e onde estão no código)

- **Nenhuma rota de produção é chamada ou alterada.** O harness importa só
  módulos de `lib/`. Nada em `app/` muda.
- **Banco só leitura.** `lib/db.ts`: o cliente recusa tudo que não é GET e
  qualquer `rpc` — o débito de nodes é um `rpc`, então não tem como sair daqui.
- **Nada sobe para o Storage de produção.** As saídas voltam como bytes
  (`deliver: dataUrl`) e ficam em disco.
- **Sem registro em `api_cost_events`.** O custo é medido no mesmo ponto da
  produção, mas fica em memória e no `ledger.json`.
- **Teto de US$ 80.** `lib/budget.ts`: toda chamada paga reserva o custo antes
  de sair; `--max-usd` só baixa o teto.
- **Chaves só do `.env.local`.** O script imprime o nome da variável que
  falta, nunca o valor.

`tests/bakeoff/harness.test.ts` cobre essas regras e o caminho inteiro com
fornecedores dublados (`npx vitest run tests/bakeoff`).

## Como cada geração é montada

Espelha a **primeira tentativa** do `/api/generate`: mesmas imagens na mesma
ordem, mesmos rótulos, mapa de bordas desde o primeiro shot, o construtor
`render-model-fidelity-v1` com o perfil de cada motor, a mesma camada de
fornecedor. Sem retry de fidelidade, sem fallback e sem corrida paralela — no
bake-off a falha é dado.

| Motor | Modelo | Rota | Perfil de prompt |
|---|---|---|---|
| vega | gemini-3-pro-image | Vertex | gemini-pro |
| quasar | dola-seedream-5-0-pro-260628 | ModelArk | seedream-pro |
| nb3 | gemini-nano-banana-3 | Vertex | gemini-flash |
| nb21 | gemini-nano-banana-2.1 | Vertex | gemini-flash |
| seedream55 | dola-seedream-5-5-261028 | ModelArk | seedream-pro |
| mai27 | MAI Image 2.7 | fal | gpt-image |
| gpt26 | gpt-image-2.6-sunburst | OpenAI | gpt-image |

Diferenças conhecidas em relação à geração original (ficam em `deviations` de
cada `result.json`):

- **Âncora, "corrigir drift" e mapa nativo do plugin** não são reproduzidos: o
  material deles não fica gravado no render.
- **Blocos F (Spaces) e G (Planta)** repetem o prompt gravado do Vega, igual
  para todos os motores. Esses fluxos têm construtor próprio em produção.
- **Seed fixa só no Vertex.** ModelArk, fal (MAI) e OpenAI não aceitam seed
  nestas rotas.
- **MAI aceita 5 imagens.** Com 4 amostras de material, a última sai para o
  mapa de bordas caber.

## Geometry score alinhado

`lib/ai/fidelity/geometry-align.ts` (flag `RENDER_GEOMETRY_ALIGN=1`, desligada;
nenhuma rota importa). O score clássico zera quando o motor devolve um canvas
de outro formato, mesmo com o projeto certo. O alinhado testa as hipóteses de
enquadramento antes de medir. O `score.json` e o `summary.csv` trazem os dois.
