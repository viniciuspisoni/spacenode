# SpaceNode 3.0 — Planta Humanizada

Construída em 04/12/2026 na branch `feat/planta-3` (worktree
`spacenode-planta3`), no padrão do Renderizar, Ampliar e Editar 3.0. Código em
`lib/plan3`, rotas `/api/plan3/read` e `/api/plan3`, tela
`/app/planta-humanizada-3`. Junta o melhor dos dois harnesses que ficaram
abertos: a #242 (Claude, nomes desenhados por nós em Geist, nota do traço) e a
#251 (Codex, correção do canal alfa). Nenhum dos dois chegou a rodar pago.

**Nada disto foi testado com dinheiro de verdade.** Motor e preço são
provisórios até o bench com plantas reais.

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

`PLAN3_ENABLED=1` **e** equipe interna (`isInternalStaff`), como os outros 3.0
antes do lançamento. Com a flag, `/app/apresentar/planta-humanizada` redireciona
para a nova; `?classico=1` mantém a antiga. Sem a flag, nada muda.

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

- **Bug no clássico:** a tela mostra 20 nodes e cobra 30 (Vega 2K depois da
  #368); o catálogo do plugin também diz 20. Sem renders desde outubro, então
  ninguém foi cobrado a mais ainda.
- Smoke logado (só equipe) com `PLAN3_ENABLED=1` depois do bench.
- Fechar a #242 e a #251 quando esta entrar.
