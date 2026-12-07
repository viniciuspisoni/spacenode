# Planta Humanizada 3.0

> **07/12/2026:** a Planta 3.0 que foi para produção é a tela de
> `/app/planta-humanizada-3` (`lib/plan3`, `docs/SPACENODE-3.0-PLANTA.md`),
> aberta a todos atrás de `PLANTA3_ENABLED`. A página de equipe `/app/planta-3`
> descrita abaixo saiu e redireciona para lá. O que segue valendo daqui: o ramo
> `version=3` da rota clássica, só para a equipe, como banco de testes de
> motores, o teste cego `tests/planta3/bench` e o preço único da 2.x.

Humanizar a planta sem mexer no projeto. Paredes, portas (posição, largura e sentido de abertura), janelas, escadas, cômodos, proporção e circulação ficam iguais à original. Materiais, mobiliário e vegetação entram conforme as opções do usuário.

O motor padrão **ainda não foi escolhido**. A escolha sai do teste cego abaixo. Até lá, o padrão é o controle (Vega).

## Onde está

| Peça | Arquivo |
| --- | --- |
| Rota (a mesma da 2.x, ramo `version=3`) | `app/api/apresentar/humanized-plan/route.ts` |
| Motores, preço e margem (client-safe) | `lib/planta3/config.ts` |
| Flag e acesso de equipe | `lib/planta3/access.ts` |
| Prompt único dos três motores | `lib/planta3/prompt.ts` |
| Tentativas e portão de tinta | `lib/planta3/generate.ts` |
| Portão geométrico (ink score) | `lib/ai/fidelity/ink-score.ts` |
| ~~Página de equipe~~ | `app/app/planta-3/page.tsx` → redireciona para `/app/planta-humanizada-3` |
| Teste cego | `tests/planta3/bench/` |

A página fica em `/app/planta-3`, e não em `/app/apresentar/planta-humanizada`, porque a página web da 2.x está sendo aposentada (04/12). A rota continua aberta para o plugin do SketchUp.

## Isolamento

- `PLANTA3_ENABLED=1` liga a 3.0. Sem a flag, `version=3` devolve **404** antes de baixar a imagem e antes de debitar.
- Com a flag, só a equipe interna (`isInternalStaff`) passa. Qualquer outra conta também recebe 404.
- Em produção, a tabela `profiles` não tem a coluna `role`. Por isso, ser da equipe significa estar na lista `INTERNAL_STAFF_EMAILS` do Vercel.
- Sem `version=3`, a rota segue exatamente como antes: Vega, JPEG, portão de geometria da 2.x. O site e o plugin não mudam.
- Os três motores usam o mesmo adaptador do Renderizar 3.0 (`RENDER3_ENGINES.altair` para o NB 2.1, `RENDER3_ENGINES.antares` para o Seedream 5.5) e o mesmo `generateImage`, com a mesma ordem de providers do Renderizar 3.0.

| Env | Padrão | O que faz |
| --- | --- | --- |
| `PLANTA3_ENABLED` | desligada | `1` libera a 3.0 para a equipe |
| `PLANTA3_FIDELITY_GATE` | ligado | `0` desliga o portão (1 tentativa, sem retry) |
| `PLANTA3_MIN_INK_SCORE` | `0.55` | nota mínima do portão de tinta |
| `PLANTA3_MAX_ATTEMPTS` | `2` | tentativas por clique; limitado a 2, que é o que o preço cobre |

## Preço: uma fonte só

**A divergência de 04/12.** A tela mostrava 20 nodes (`APRESENTAR_TOOLS.humanized_plan.nodes`), e a rota cobrava 30 (`getNodesCost('vega', '2k')`). A isométrica tinha o mesmo problema. Agora:

- `apresentarToolNodes(tool)` (em `lib/apresentar/config.ts`) é a fonte única da 2.x. A rota, a tela e o catálogo do plugin leem dela. O hub do Apresentar mostra `tool.nodes`, que agora vem de `getNodesCost('vega', '2k')`, a mesma tabela que a rota cobra.
- `planta3Nodes(engine)` (em `lib/planta3/config.ts`) é a fonte única da 3.0. A página de equipe e a rota leem dela.
- A tela manda `expectedNodes` com o preço que mostrou. Se o preço mudou, a rota devolve **409** com o preço novo **antes** do débito. Sem `expectedNodes`, como no plugin, a rota cobra normalmente.

Regra da 3.0: margem bruta de 80% no Essence anual (US$ 0,02588 por node), no **pior caso do clique**. O pior caso considera duas tentativas, as duas no fal (a rota mais cara), e soma o mapa de bordas como imagem extra no retry do Seedream. O valor sobe de 5 em 5 nodes.

| Motor | Endpoint | 1 tentativa | Pior caso | Nodes | Margem no pior caso |
| --- | --- | ---: | ---: | ---: | ---: |
| Vega (controle) | Nano Banana Pro edit | US$ 0,150 | US$ 0,300 | 60 | 80,7% |
| Quasar 3.0 (NB 2.1) | `google/nano-banana-2.1/edit` | US$ 0,062 | US$ 0,124 | 25 | 80,8% |
| Antares 3.0 (Seedream 5.5) | `bytedance/seedream/v5.5/edit` | US$ 0,0525 | US$ 0,117 | 25 | 81,9% |

O preço do NB 2.1 é por token e ainda não foi conferido na fatura. O preço final de cada motor sai do teste cego, pelo **custo medido por planta utilizável**.

O hedge do Vertex (45 s) pode cobrar duas vezes a mesma tentativa. A estimativa de custo registra isso (`est_usd` dobra), mas o preço não cobre esse caso, para não inflar o clique por uma exceção. O relatório do teste mostra se ele acontece.

## Como a geração preserva a planta

1. **Prompt único** para os três motores. Ele traz um bloco GEOMETRY LOCK (paredes, portas e sentido de abertura, janelas, escadas e rampas, elementos fixos, cômodos, proporção, vista) e um bloco CIRCULATION (portas, corredores e patamares livres, cerca de 80 cm de passagem). Cada opção desligada vira uma proibição explícita, como "add NO furniture" ou "add NO new text". Instruções extras do usuário nunca se sobrepõem às duas travas.
2. **Portão de tinta** (`computeInkScore`). Ele compara os traços da original com os da saída, no total e por região. Uma parede que some ou se desloca derruba a nota. Nos testes com plantas sintéticas, uma parede movida tirou 0,37 e uma saída fiel tirou 1,00.
3. **Retry com mapa de bordas.** Se a nota ficar abaixo de 0,55, a segunda tentativa leva o mapa de bordas da original como imagem 2 e um reforço no prompt. A rota entrega a melhor das duas. Se a segunda falhar, entrega a primeira. O clique é cobrado **uma vez**, e o estorno só acontece se nenhuma tentativa gerar imagem.

**Limite conhecido.** O portão detecta traço removido ou deslocado. Ele não detecta traço **adicionado**, como um móvel na frente da porta ou uma parede nova fechando um vão. Esses casos ficam com o bloco de circulação do prompt e com a avaliação humana do teste cego. O relatório mede quanto o portão concorda com o olho humano.

## Validação local (sem custo)

```bash
npx vitest run tests/apresentar tests/planta3 tests/fidelity
```

- `tests/apresentar/humanized-plan-route.test.ts` cobre:
  - preço igual na tela e no débito, nas duas versões;
  - 409 quando o preço muda;
  - saldo insuficiente: 402, sem upload, sem geração e sem estorno;
  - estorno quando o provider falha;
  - flag desligada e conta fora da equipe: 404;
  - motor inválido: 400;
  - mesmo prompt, 2K e PNG nos três motores;
  - retry com mapa de bordas e débito único.
- `tests/planta3/flow.test.ts` passa pela rota real com o portão de tinta **de verdade**. A primeira saída tem uma parede movida e é reprovada. O retry leva o mapa de bordas real, a rota entrega a saída fiel e debita uma vez.
- `tests/planta3/planta3.test.ts` confere a margem de 80% no pior caso, o reuso dos adaptadores e as travas do prompt.
- `tests/planta3/bench/logic.test.ts` confere as contas do relatório e verifica que a página cega não vaza o motor.

## Teste em produção (equipe)

1. No Vercel, em Production: `PLANTA3_ENABLED=1`, com o seu e-mail em `INTERNAL_STAFF_EMAILS`. A variável só vale a partir do deploy seguinte.
2. Abra `https://spacenode.app/app/planta-3`. Quem está fora da equipe recebe 404, e a página não aparece no menu, como o Renderizar 3.0.
3. Para comparar os motores, gere a **mesma planta** nos três: Vega, Quasar 3.0 e Antares 3.0, com as mesmas opções (estilo imobiliário premium, nível equilibrado, opções padrão). Cada clique cobra o preço que a tela mostra: 60, 25 e 25 nodes.
4. Avalie com os critérios da seção "Avaliação" abaixo. Cada geração fica no Histórico com o motor. No banco, `renders.config_snapshot` traz `planta3: true`, as tentativas, a nota do portão e o custo estimado.

O teste cego local abaixo continua disponível para quando as chaves estiverem no `.env.local`.

## Teste cego: 12 plantas × 3 motores

As 36 saídas passam pela **rota real** (`POST /api/apresentar/humanized-plan` com `version=3`), com o mesmo pedido para todos os motores:

- estilo imobiliário premium;
- nível equilibrado;
- opções padrão;
- 2K, PNG;
- mesmo prompt.

Só o motor muda. Cada saída debita os nodes da conta de equipe e aparece no Histórico dessa conta.

### Antes de rodar

1. **12 plantas** em `tests/planta3/bench/data/inputs/` (PNG, JPG ou WEBP). A pasta está no `.gitignore`. Para variar o tipo de projeto, crie um `manifest.json` opcional: `{"planta-01.png": {"projectType": "casa"}}`.
2. **`.env.local`** na raiz do worktree, nunca na linha de comando, com:
   - `FAL_KEY`;
   - `NEXT_PUBLIC_SUPABASE_URL`;
   - `SUPABASE_SERVICE_ROLE_KEY`;
   - `PLANTA3_BENCH_USER_ID`, uma conta de equipe com pelo menos **1320 nodes**;
   - `PLANTA3_BENCH_USER_EMAIL`;
   - as chaves do Vertex e da ModelArk, se for para repetir a rota de produção.
3. Rode a fase `check`, que é grátis. Ela confere as envs (só presença), as plantas, se a conta é de equipe e o saldo.

### Comandos

```bash
PLANTA3_BENCH=1 PLANTA3_BENCH_PHASE=plan npx vitest run tests/planta3/bench --reporter=verbose
```

```bash
PLANTA3_BENCH=1 PLANTA3_BENCH_PHASE=check npx vitest run tests/planta3/bench --reporter=verbose
```

```bash
PLANTA3_BENCH=1 PLANTA3_BENCH_PHASE=generate PLANTA3_BENCH_APPROVE_USD=8 npx vitest run tests/planta3/bench --reporter=verbose
```

```bash
PLANTA3_BENCH=1 PLANTA3_BENCH_PHASE=labels npx vitest run tests/planta3/bench --reporter=verbose
```

```bash
PLANTA3_BENCH=1 PLANTA3_BENCH_PHASE=report npx vitest run tests/planta3/bench --reporter=verbose
```

| Fase | Custo | O que faz |
| --- | --- | --- |
| `plan` | grátis | estimativa das 36 saídas |
| `check` | grátis | envs, plantas, conta de equipe, saldo |
| `generate` | **pago** | 36 chamadas à rota; grava PNG, metadados e ledger em `data/outputs/` |
| `labels` | grátis | copia as saídas com nome cego e gera `data/labels.html` |
| `report` | grátis | lê `data/labels.json` e gera `data/report.md` |

O `generate` recusa rodar sem `PLANTA3_BENCH_APPROVE_USD` e recusa se a estimativa passar do teto. Ele também exige exatamente 12 plantas (`PLANTA3_BENCH_ANY_COUNT=1` libera outro número).

Durante a execução, cada chamada reserva o próprio pior caso, e nenhuma chamada nova sai depois que o teto é atingido. As chamadas já em voo terminam: são 3 por planta, com 2 plantas em paralelo (`PLANTA3_BENCH_CONCURRENCY`).

O `generate` é retomável: saída que já tem arquivo não é chamada de novo.

### Estimativa das 36 saídas

| Motor | Chamadas | 1 tentativa | Todas com retry | Pior caso com hedge |
| --- | ---: | ---: | ---: | ---: |
| Vega (controle) | 12 | US$ 1,80 | US$ 3,60 | US$ 6,82 |
| Quasar 3.0 (NB 2.1) | 12 | US$ 0,74 | US$ 1,49 | US$ 2,70 |
| Antares 3.0 (Seedream 5.5) | 12 | US$ 0,63 | US$ 1,40 | US$ 2,81 |
| **Total** | **36** | **US$ 3,17** | **US$ 6,49** | **US$ 12,32** |

- O teto sugerido é **US$ 8**: cobre todas as saídas com retry, com folga.
- A execução debita **1320 nodes** da conta de equipe (60 + 25 + 25 por planta). Esses nodes são estornados quando uma saída falha.
- O pior caso com hedge exige que todas as tentativas sejam duplicadas pelo hedge. Se isso começar a acontecer, o teto para a execução.

### Avaliação

Abra `tests/planta3/bench/data/labels.html` direto do disco. Cada planta mostra a original e as três saídas em ordem embaralhada, como Saída A, B e C. A página não mostra motor, nota do portão, latência nem custo, e os arquivos têm nome cego. O controle "Sobrepor original" põe a original por cima da saída para conferir parede por parede.

**Reprova a saída** qualquer um destes casos:

- **Geometria alterada:** parede, porta (posição, largura ou sentido de abertura), janela, escada, cômodo ou proporção e enquadramento diferentes da original.
- **Circulação alterada:** porta bloqueada, corredor obstruído ou escada obstruída.
- **Falha de geração:** a saída que não gerou imagem conta como reprovada.

Nas aprovadas, dê **acabamento de 1 a 5**: materiais, mobiliário coerente com o cômodo, vegetação, sombras e leitura geral.

No fim, clique em "Exportar labels.json" e mova o arquivo para `tests/planta3/bench/data/labels.json`.

### Relatório (`data/report.md`)

Por motor, o relatório traz:

- **Aprovação:** aprovadas / 12, com intervalo de Wilson, e os motivos de reprovação.
- **Acabamento médio**, só nas aprovadas.
- **Latência** p50 e p90 do clique inteiro, com retry.
- **Custo por planta utilizável**: tudo o que se gastou (retries, hedge, falhas) dividido pelas aprovadas. O relatório converte esse custo em nodes a 80% de margem no Essence anual e mostra lado a lado o preço do clique e a margem dele.
- **Tentativas médias e taxa de retry.**
- **Concordância do portão com o olho humano**: sensibilidade e especificidade por limite de nota, para calibrar `PLANTA3_MIN_INK_SCORE`.

**Leitura sugerida para o motor padrão** (a decisão é da equipe):

1. Sai quem aprova menos plantas que o controle.
2. Entre os que ficam, vence o maior acabamento.
3. Empate de até 0,25 no acabamento vai para o menor custo por planta utilizável e, depois, para a menor latência.

Com o motor escolhido, o preço da 3.0 é recalculado pelo custo medido por planta utilizável. Depois disso, a flag pode sair da equipe.
