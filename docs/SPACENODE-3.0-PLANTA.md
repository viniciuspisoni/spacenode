# SpaceNode 3.0 — Planta Humanizada

Construída em 04/12/2026 na branch `feat/planta-3` (worktree
`spacenode-planta3`), no padrão do Renderizar, Ampliar e Editar 3.0. Código em
`lib/plan3`, rotas `/api/plan3/read` e `/api/plan3`, tela
`/app/planta-humanizada-3`. Junta o melhor dos dois harnesses que ficaram
abertos: a #242 (Claude, nomes desenhados por nós em Geist, nota do traço) e a
#251 (Codex, correção do canal alfa). Nenhum dos dois chegou a rodar pago.

**No ar para todos desde 07/12/2026** (dono: "vamos finalizar para colocar em
produção", abrindo direto para todos, como o Editar 3.0). Até o merge, nada
disto tinha rodado com dinheiro de verdade: motor e preço seguem provisórios
até o bench com plantas reais, e o que aparecer em produção é corrigido depois.

Em 06/12 entrou na main uma outra Planta 3.0, a #417 (página de equipe em
`/app/planta-3`, tela clássica com seletor Vega/Quasar/Antares e refação pelo
portão de tinta). O dono escolheu esta tela para produção. Da #417 ficaram: o
portão de tinta em `lib/ai/fidelity/ink-score.ts` (era o mesmo código; a cópia
em `lib/plan3` saiu), a chave `PLANTA3_ENABLED`, o preço único da 2.x
(`apresentarToolNodes` + `expectedNodes`) e o ramo `version=3` da rota clássica
como banco de testes de motores, só para a equipe
(`docs/PLANTA-HUMANIZADA-3.0.md`). `/app/planta-3` redireciona para cá.

## O que muda para o usuário

- A planta entra por clique, arrastar ou Ctrl+V / ⌘V. O servidor normaliza
  (gira pelo EXIF, fundo branco, até 2560 px) e **lê a planta antes de
  cobrar**: ambientes, área impressa, se já há nomes escritos e se há área
  externa.
- Os nomes aparecem **por cima da planta original antes de pagar**. A pessoa
  renomeia ou tira um ambiente na lista ao lado, de graça, antes e depois de
  gerar.
- Uma escolha de estilo: **Realista**, **Clean** ou **Aquarela**. Mais
  "Nomes dos ambientes": **Desenhar** ou **Sem nomes**. Quando a planta já traz
  nomes impressos, o padrão é Sem nomes (os dela ficam).
- O botão é "Humanizar". Preço provisório: **15 nodes** (o clássico cobra 30).
- O resultado mostra os nomes por cima, "ver original", "baixar ↓" (PNG no
  tamanho da saída, com os nomes assados em Geist) e "ampliar →".
- Sem saldo, o bloco de "Faltam X nodes" (`InsufficientNodesCta`).
- Pílula "Planta clássica →" na tela nova e "Planta Humanizada 3.0 →" na
  clássica, como nos outros módulos.

## Acesso

Uma chave só: `PLANTA3_ENABLED=1` (Production na Vercel), e qualquer conta
logada entra, como o Renderizar, o Ampliar e o Editar 3.0. Com a chave,
`/app/apresentar/planta-humanizada` (o item do menu) redireciona para a nova;
`?classico=1` mantém a antiga. O plugin do SketchUp segue na rota clássica.

Desligar = apagar `PLANTA3_ENABLED` e fazer redeploy: a tela some, as rotas
`/api/plan3/*` respondem 404 e o menu volta para a clássica. A mesma chave
desliga também o ramo de motores da equipe (`version=3`).

## Decisões provisórias (o dono confirma)

1. **Estilo no lugar de "nível".** A #251 tinha um controle de intensidade; a
   tela nova tem só o estilo, e a fidelidade ao traço é fixa e máxima.
2. **Os nomes são nossos, nunca do modelo.** Com "Desenhar", o prompt manda o
   modelo **não escrever nada e apagar o texto impresso**; os nomes entram
   depois, em vetor, no navegador. Com "Sem nomes", o texto da planta fica e o
   modelo não acrescenta nenhum. Modelo de imagem erra letra; nós não.
3. **Motor provisório: Antares 3.0** (Seedream 5.5), 15 nodes. Os quatro
   candidatos são os do Renderizar 3.0, com os mesmos nomes. `PLAN3_ENGINE`
   troca sem deploy.
4. **Nota do traço só como telemetria.** Calcula quanto das linhas da planta
   sobreviveu (`lib/plan3/ink-score.ts`) e grava no render, mas não refaz nem
   reprova nada até o bench calibrar um limiar.
5. **Proporção.** Se a saída voltar até 3% fora da proporção da planta, ela é
   esticada para bater (os nomes caem no lugar). Acima disso fica como veio e
   os nomes desligam, com aviso na tela.

## Preço

Régua do 3.0 (`nodesForUsd`: margem ≥ 80% no Essence anual, de 5 em 5), com a
leitura (US$ 0,002) somada:

| Motor | Modelo | US$/img (fal, 2K) | Nodes |
|---|---|---|---|
| Antares 3.0 | Seedream 5.5 | 0,0525 | 15 |
| Quasar 3.0 | Nano Banana 2.1 | 0,062 | 15 |
| Rigel 3.0 | MAI Image 2.7 Flash | 0,045 | 10 |
| Sirius 3.0 | MAI Image 2.7 | 0,15 | 30 |

Os valores de `renders.engine` já são aceitos pelo banco (migrations do
Renderizar 3.0). Nenhuma migration nova.

## Histórico

O render grava `config_snapshot.plan3 = true`, estilo, nomes, leitura e a nota
do traço. O Histórico mostra "Planta Humanizada 3.0", estilo, "Nomes dos
ambientes" e "Fidelidade do traço"; "Refazer" volta para a tela nova.

## Bench

`tests/bench-plan3` (dados em `tests/bench-plan3/data/`, fora do git). Fases
`plan`, `check`, `sheet` e `report` são grátis; `generate` é paga e exige
`BENCH_PLAN3_APPROVE_USD`. Mesmo preparo, leitura, prompt e regra de nomes do
app; todos os motores pelo fal. A página cega (`data/sheet.html`) reaproveita a
do bench do Renderizar, com motivos de planta. Estimativa: **~US$ 3,10 por 10
plantas** nos quatro motores, estilo Realista.

Plantas: só do dono ou com autorização. Elas sobem para o fal e para o Gemini
como no app.

## Pendências conhecidas

- ~~Bug no clássico: a tela mostrava 20 nodes e cobrava 30.~~ Corrigido pela
  #417 (fonte única `apresentarToolNodes`).
- Olhada logada em produção com plantas reais (primeiras gerações pagas).
- Bench com plantas do dono para confirmar motor e preço.
- Fechar a #242, a #251 e a #411 (a #417 já corrigiu o 20 × 30) quando esta
  entrar.
