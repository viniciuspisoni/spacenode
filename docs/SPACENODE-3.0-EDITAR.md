# SpaceNode 3.0 — Editar

Estudo de 30/11/2026, feito sobre o `main` (`a1d3c143`). Nada foi implementado e nenhuma chamada paga foi feita. Usa como molde o [estudo do Renderizar 3.0](SPACENODE-3.0-RENDERIZAR.md) e os números medidos no bench dele (`tests/bench3/`). Preço marcado "a conferir" vem de revendedor ou de estimativa por token.

## 1. Resumo

- **O problema do Editar hoje não é o motor, é o caminho até ele.** Nos últimos 60 dias, 18 de 110 pedidos (16%) falharam ou foi rejeitado antes de chegar a um resultado. Quase todas as falhas são de interface (seleção, escolha de ação), não do modelo.
- **As pessoas escrevem o que querem; a tela pede que escolham uma ação antes.** "Trocar material" virou a gaveta de tudo: 64% das edições, incluindo "adicione luz no spot" e "acender as fitas de LED". Pedidos de luz no ambiente inteiro são rejeitados pelo próprio portão (`global_redesign`).
- **Edição é local, então pode ser barata.** O modelo só precisa ver a região marcada, em ~1 MP. Com o MAI-Image-2.7 (o mais aceito no bench do Renderizar) cobrado por token, uma edição local custa ~US$ 0,04, contra US$ 0,045–0,135 de um render 2K.
- **Proposta:** uma caixa de texto ("o que você quer mudar?"), marcação opcional, e a IA decide o resto: entende o pedido, acha a região sozinha quando ninguém marcou, escolhe o motor e entrega **2 opções**. Pedido que é só de exposição ("ficou escuro") sai **grátis**, sem IA generativa.
- **Preço proposto: 8 nodes por edição** (hoje 18), com margem de 76% no Essence anual no caminho mais caro. Fica bem abaixo do Renderizar 3.0 (~15 nodes), o que mantém a regra "editar custa menos que gerar".
- **Antes de trocar motor: um bench barato de ~US$ 12** com 30 pedidos reais de edição, nos mesmos moldes da triagem do Renderizar.

## 2. O que os dados de produção dizem

Fonte: `edit_v3_jobs`, 60 dias até 30/11/2026, todas as rotas do V4 (Seedream 5.0 Pro pela ModelArk, 18 nodes).

| Ação escolhida | Concluídas | Falhou | Rejeitada pelo portão |
| --- | ---: | ---: | ---: |
| Trocar material | 61 | 4 | 3 |
| Remover | 14 | 0 | 0 |
| Refinar | 9 | 1 | 2 |
| Inserir | 8 | 8 | 0 |
| Substituir objeto | 1 | 0 | 0 |

Volume: 30–100 edições por mês, de 7 a 12 pessoas, contra 430–590 renders por mês. O Editar é ~10% do uso do Renderizar.

**Quatro achados:**

1. **A escolha de ação não corresponde ao pedido.** Em "Trocar material" aparecem pedidos de luz ("adicione iluminação nas fitas"), de cor ("rodapé preto"), de correção ("o tapete é verde") e até de inserção ("inserir espelho na área demarcada"). Em "Remover" aparece "retire a iluminação dos móveis". As pessoas escolhem a primeira ação que parece servir.
2. **"Inserir" falha em metade das vezes, e sempre pelo mesmo motivo.** 6 das 8 falhas dizem "a seleção cobre quase toda a imagem"; 3 falhas de "Trocar material" dizem "a seleção está vazia". O mesmo pedido é repetido 2 ou 3 vezes seguidas. Vale investigar antes de qualquer outra coisa (seção 9): ou a marcação chega invertida ou vazia ao servidor, ou a dilatação da máscara estoura o limite.
3. **Luz é um pedido frequente e o produto recusa.** "A imagem ficou muito escura", "ajustar a iluminação para uma luz natural suave", "esse reflexo não existe, não tem janela desse lado". O portão `global_redesign` rejeita a mudança de luz no ambiente todo porque ela altera a imagem inteira, que é justamente o pedido. O bench do Renderizar mostrou que **todos os motores escurecem o print**; parte desses pedidos é consequência do render, e a correção de exposição de lá (`tests/bench3/exposure.ts`) resolve sem custo.
4. **Metade das trocas de material é sem marcação** (32 de 61). A pessoa escreve "troque o piso por laminado bege claro" e espera que a IA ache o piso. Hoje isso manda a imagem inteira ao modelo e confia no portão.

## 3. Princípios do Editar 3.0

1. **Escrever é a interface.** Uma caixa de texto. A ação deixa de ser escolha do usuário e passa a ser leitura da IA.
2. **Marcar é opcional e acelera.** Quem marca diz onde; quem não marca diz o quê ("o piso", "a cadeira da esquerda") e a IA acha a região.
3. **Fora da região, nada muda, por construção.** O recompose com máscara e o portão de drift do V4 continuam: são o que garante "só mexi onde você pediu".
4. **Duas opções por clique**, como no Renderizar 3.0. No bench, ter 2 tiros levou todos os prints a ter ao menos 1 resultado entregável.
5. **O que não precisa de IA generativa não custa nodes.** Exposição, contraste e temperatura de cor já existem nas ferramentas do Finalizar.

## 4. Como fica a tela

- **Palco:** a imagem, com a marcação por cima.
- **Marcação** (opcional): clique no objeto (seleciona a peça inteira), pincel, borracha. A varinha e o "Ajustar a seleção" do V4 continuam, recolhidos num menu "mais".
- **Caixa de texto**, com atalhos que só preenchem o texto:
  - Trocar piso
  - Mudar a cor da parede
  - Remover objeto
  - Acender as luminárias
  - Deixar mais claro
- **Amostra** (opcional): anexar a foto de um material ou objeto. Entra como referência, com a trava de cor medida no bench (`colourLock`).
- **Botão único:** "Editar · 8 nodes".
- **Resultado:** 2 opções lado a lado. Escolher uma a torna a nova base, e a próxima edição parte dela. O Histórico guarda a cadeia.

Sai da tela: o seletor de 5 ações, os campos de preservação, intensidade e borda, e as notas explicativas de cada ação. A IA decide esses parâmetros a partir do texto.

## 5. O pipeline

```
texto + imagem + marcação (opcional) + amostra (opcional)
  │
  ├─ 1. Interpretação ─ Claude Haiku 5.5 (~US$ 0,001)
  │     JSON: tipo de pedido, alvo em palavras, escopo (local/global), se precisa de região
  │
  ├─ 2a. Só exposição? ─────────────── ajuste tonal no navegador, 0 nodes
  ├─ 2b. Local sem marcação ────────── SAM 3 por texto ("piso") → máscara (US$ 0,005)
  │
  ├─ 3. Geração
  │     local:  recorte da região (piso de 512 px, já existe) → motor de edição a ~1 MP, 2 opções
  │     global: imagem inteira a 2K → motor rápido, 1 opção + correção de exposição
  │
  ├─ 4. Acabamento (grátis): recompose com máscara + casamento de exposição com o entorno
  │
  └─ 5. Portão (grátis): drift fora da máscara, mudança dentro dela, "não mudou nada"
```

**Por que a interpretação é o Haiku:** é uma classificação curta com saída estruturada, e a leitura do bench mostrou que o Haiku 5.5 custa centavos de centavo por chamada. Se errar, o custo é baixo: o portão pega "não mudou nada", e a pessoa refaz sem pagar.

**Por que o SAM 3 por texto:** ele devolve a máscara do "piso" ou da "cadeira" a partir de uma palavra, por ~US$ 0,005. É isso que faz "troque o piso" funcionar sem marcação e ainda com a garantia do recompose. A máscara aparece na tela junto com o resultado, para a pessoa ver o que foi considerado "piso".

**Pedidos globais de luz** ("mais clara", "noite", "acender tudo") deixam de ser rejeitados. Passam a ter um caminho próprio: a imagem inteira vai ao motor, o portão de drift é trocado por um portão de **geometria** (as bordas têm que continuar no lugar), e a exposição é casada com o original.

## 6. Motores candidatos

Custo por edição. Local = saída de ~1 MP; global = 2K.

| Motor | Local (~1 MP) | Global (2K) | Por que entra |
| --- | ---: | ---: | --- |
| **MAI-Image-2.7** | ~0,035 | ~0,15 | Líder do bench do Renderizar (9/10 aceitos) e 1º no Artificial Analysis de edição. Cobra por token, então fica barato em recorte. |
| **MAI-Image-2.7 Flash** | ~0,011 | 0,045 | 20 s, o mais rápido do bench. Com o prompt reforçado, aplicou a amostra de piso 4/4 sem vazar. |
| Seedream 5.5 | 0,041 + 0,012 por referência | 0,053 | Sucessor do motor atual, preço fixo por imagem. |
| Nano Banana 2.1 | ~0,04 (a conferir) | 0,050–0,062 | 9º na Arena de edição. Fraco no bench do Renderizar (3/10). |
| Qwen-Image-Edit (inpaint) | ~0,03 | ~0,12 | Endpoint de inpainting com máscara nativa. |
| FLUX.2 Pro (edit) | ~0,03–0,06 | ~0,10 | Referência de edição local de pesos abertos. |
| Bria Eraser | 0,04 | — | Especialista só em remover, treinado em dados licenciados. Só para "remover". |
| Seedream 5.0 Pro (atual) | 0,045 (ModelArk) | 0,045 | Controle. 50–140 s por edição. |
| GPT Image 2.6 Flare | ~0,05–0,07 | ~0,13 | Referência de topo, provavelmente caro demais para 8 nodes. |

Os preços do MAI são por token (US$ 34/M de saída no 2.7 e US$ 10/M no Flash, ~1.024 tokens por MP) e não foram medidos em recorte. O bench confirma.

**Aposta antes do bench:** MAI-Image-2.7 Flash para as 2 opções locais e para o global; MAI-Image-2.7 quando há amostra de material, porque no bench do Renderizar ele aplicou a amostra onde o Flash ignorou com o prompt base.

## 7. Preço

Régua do Renderizar 3.0: margem de 75% no Essence anual, **US$ 0,00647 por node**, com fator de desperdício de 1,08.

| Caminho | Composição | Custo | Nodes p/ 75% |
| --- | --- | ---: | ---: |
| Só exposição | nada pago | 0 | **0** |
| Local, 2 opções (Flash) | Haiku + SAM 3 + 2 × Flash 1 MP | US$ 0,030 | 5 |
| Local com amostra, 1 opção (MAI 2.7) | Haiku + SAM 3 + MAI 2.7 1 MP + referência | US$ 0,045 | 8 |
| Global de luz, 1 opção (Flash 2K) | Haiku + Flash 2K | US$ 0,046 | 8 |
| Local, 2 opções (MAI 2.7) | Haiku + SAM 3 + 2 × MAI 2.7 1 MP | US$ 0,077 | 13 |

**Proposta: preço único de 8 nodes por edição.** O caminho mais caro que cabe nele define o teto; os outros sobram em margem. Preço que muda conforme o que a IA entendeu confunde mais do que ajuda.

| Plano | Receita a 8 nodes | Margem no pior caminho (US$ 0,050) |
| --- | ---: | ---: |
| Essence anual | US$ 0,207 | 76% |
| Studio anual | US$ 0,139 | 64% |

**Comparação com hoje:** o V4 cobra 18 nodes por um custo de US$ 0,045, o que dá ~90% de margem no Essence, mas fica mais caro que o Renderizar 3.0 proposto (~15 nodes). A regra "editar custa menos que gerar" quebraria. O teto automático do `lib/edit-v4/pricing.ts` cortaria para 14 nodes sozinho, mas ainda assim o preço dobraria o do caminho barato.

**Mudança de base a decidir:** o V4 calcula margem sobre o node mais barato que existe (Office anual, R$ 0,0729) com alvo de 80%. O 3.0 usa o Essence anual com alvo de 75%. A tabela acima segue o 3.0.

## 8. Bench do Editar

O bench reaproveita `tests/bench3/`: ledger com teto de gasto, página de rótulos cega e correção de exposição.

**Conjunto: 30 pedidos de edição.** Os prints vêm dos inputs do bench do Renderizar, e os pedidos são reescritos a partir dos tipos que aparecem em produção, sem texto de cliente:

| Tipo | Casos |
| --- | ---: |
| Trocar piso ou revestimento, sem marcação | 6 |
| Trocar cor de parede, teto ou marcenaria | 5 |
| Trocar material com amostra | 4 |
| Remover objeto ou reflexo | 5 |
| Inserir (luminária, planta, LED, espelho) | 5 |
| Luz no ambiente (clarear, acender, entardecer) | 5 |

**Motores:** MAI 2.7, MAI Flash, Seedream 5.5, Qwen-Image-Edit, FLUX.2 Pro, Seedream 5.0 Pro (controle), mais o Bria Eraser só nos 5 de remover. Cada caso roda uma vez por motor (`BENCH3_REPEAT=1`).

**Custo estimado:** ~210 edições × ~US$ 0,045 em média + SAM 3 e Haiku ≈ **US$ 10–12**. Teto proposto: `BENCH3_APPROVE_USD=15`.

**O que se mede:**

- Aceite humano ("entregaria ao cliente?") por motor e por tipo de pedido.
- Drift fora da máscara (grátis).
- Acerto da interpretação do Haiku, contra o tipo esperado.
- Acerto da máscara do SAM 3, contra uma máscara desenhada à mão em 10 casos.
- Latência.

**Critério:** vence o motor com mais aceite entre os que cabem em 8 nodes. O número que decide é o custo por edição aceita, não o custo por chamada.

### Como ficou implementado (30/11)

Código em `tests/bench3/editar/`. As fases grátis já rodaram; as pagas esperam aprovação.

- **Base:** os 14 renders do MAI-Image-2.7 do bench do Renderizar (`<print>--mai27--1.png`). Em produção se edita render, não print do SketchUp.
- **Casos** (`cases.ts`): 30 pedidos, na distribuição da tabela acima. Para a região:
  - 20 usam um alvo em inglês para o SAM 3;
  - os 5 de inserir usam uma caixa marcada à mão.
- **Região:** os motores recebem a máscara do alvo escrito à mão, para não punir motor por erro de interpretação. A máscara do alvo que o Haiku tirou do texto é gerada à parte e só entra no relatório.
- **Recorte:** caixa + 25% de folga, lado mínimo de 512 px, saída de ~1 MP. Os motores que cobram por MP arredondado para cima (FLUX.2, Qwen) ficam em até 1024² para não pagar 2 MP.
- **Recomposição:** só dentro da máscara, com borda suave. Antes de colar, cor e exposição são casadas com o render na parte do recorte fora da máscara, com limite de ±25%.
- **Motores:**
  - MAI 2.7, MAI 2.7 Flash, Seedream 5.5, FLUX.2 Pro Edit, Qwen-Image-Edit 2511 e Seedream 5.0 Pro (o motor atual, como controle);
  - Qwen Inpaint, com máscara nativa;
  - Bria Eraser (FIBO-Edit 1.5), só nos casos de remover;
  - um ajuste tonal grátis nos casos de luz e exposição.
- **Preços conferidos nas páginas da fal em 30/11:**
  - MAI 2.7 em 1K: US$ 0,043.
  - MAI 2.7 Flash em 1K: US$ 0,0128.
  - FLUX.2 Pro: US$ 0,03 no 1º MP, mais US$ 0,015 por MP extra.
  - Qwen: US$ 0,03 por MP.
  - Bria Eraser: US$ 0,04.
  - SAM 3: US$ 0,005.
- **Plano de custo** (fase `plan`): **US$ 9,11** no total, sendo US$ 8,85 de geração, US$ 0,20 de SAM 3 e US$ 0,06 de Haiku.

Comandos (PowerShell não aceita a sintaxe `VAR=x` antes do comando; rodar pelo Git Bash):

```
BENCH3_EDITAR=1 EDITAR_PHASE=check npx vitest run tests/bench3/editar/editar.test.ts --reporter=verbose
BENCH3_EDITAR=1 EDITAR_PHASE=interpret BENCH3_APPROVE_USD=1  npx vitest run tests/bench3/editar/editar.test.ts --reporter=verbose
BENCH3_EDITAR=1 EDITAR_PHASE=mask      BENCH3_APPROVE_USD=1  npx vitest run tests/bench3/editar/editar.test.ts --reporter=verbose
BENCH3_EDITAR=1 EDITAR_PHASE=generate  BENCH3_APPROVE_USD=12 npx vitest run tests/bench3/editar/editar.test.ts --reporter=verbose
BENCH3_EDITAR=1 EDITAR_PHASE=page   npx vitest run tests/bench3/editar/editar.test.ts   # data/editar/labels.html
BENCH3_EDITAR=1 EDITAR_PHASE=report npx vitest run tests/bench3/editar/editar.test.ts   # depois de exportar editar-labels.json
```

### Resultado (30/11, rótulos cegos do dono)

Rodou inteiro por **~US$ 17,4**, contando a refação depois do bug de recomposição. Foram 198 resultados, todos rotulados.

| Motor | Aceitos | IC 95% | US$ por chamada | US$ por aceito | Tempo p50 |
| --- | ---: | --- | ---: | ---: | ---: |
| **MAI-Image-2.7 Flash** | **12/30 (40%)** | 25–58% | 0,019 | **0,047** | 19 s |
| Seedream 5.5 | 10/29 (34%) | 20–53% | 0,054 | 0,157 | 22 s |
| FLUX.2 Pro Edit | 9/29 (31%) | 17–49% | 0,060 | 0,192 | 19 s |
| MAI-Image-2.7 | 7/29 (24%) | 12–42% | 0,059 | 0,243 | 28 s |
| Qwen-Image-Edit 2511 | 5/25 (20%) | 9–39% | 0,030 | 0,150 | 16 s |
| Seedream 5.0 Pro (motor atual) | 4/25 (16%) | 6–35% | 0,068 | 0,426 | 30 s |
| Qwen-Image-Edit Inpaint | 1/21 (5%) | 1–23% | 0,030 | 0,630 | 15 s |
| Bria Eraser (só remover) | 2/5 | 12–77% | 0,040 | 0,100 | 13 s |
| Ajuste tonal grátis (luz e exposição) | 2/5 | 12–77% | 0 | 0 | 0 s |

Aceitos por tipo de pedido:

| Tipo | Flash | Seedream 5.5 | FLUX.2 | MAI 2.7 | Qwen 2511 | Atual | Casos com algum aceito |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Piso e tapete | 2/6 | **4/6** | 3/6 | 0/6 | 1/6 | 1/6 | 5/6 |
| Cor | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | **0/5** |
| Amostra | 2/4 | 2/4 | 3/4 | 2/4 | 3/4 | 2/4 | 3/4 |
| Remover | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 2/5 (Bria) |
| Inserir | 3/5 | 3/5 | 1/5 | 3/5 | 1/5 | 1/5 | 4/5 |
| Luz e exposição | **5/5** | 1/4 | 2/4 | 2/4 | – | – | 5/5 |

O que dá para tirar:

1. **O MAI 2.7 Flash é o motor-base.** Tem o maior aceite e é o mais barato. O custo por edição aceita é 9× menor que o do motor atual: US$ 0,047 contra US$ 0,426.
2. **O motor atual (Seedream 5.0 Pro) é o pior entre os gerais.** Aceite de 16%, a chamada mais cara e a mais lenta.
3. **Luz e exposição** passaram 5 de 5 no Flash, com a imagem inteira, sem recorte.
4. **"Cor" reprovou em todos os motores (0 de 35), e "remover" em todos os geradores (0 de 30).** Quando todo motor falha junto, a causa provável é o pipeline. Os motores não explicam esse resultado.
   - Na cor, a troca acontece (a parede do e07 ficou verde no Flash), então o defeito deve estar na máscara do SAM: furos, bordas e partes que ficam de fora.
   - No remover, o gerador deixa uma placa lisa no lugar do objeto, com luz diferente da parede. A sombra também fica, porque a máscara não cresce para pegá-la. O Bria, que é um apagador dedicado, foi o único a passar.
5. **Roteamento por tipo** (Flash como padrão, Seedream 5.5 em piso e tapete, Bria em remover): 17 de 30 (57%), contra 12 de 30 só com o Flash.
6. **Preço:** com a régua de 75% no Essence, 8 nodes dão um orçamento de ~US$ 0,05 por edição. O Flash custa US$ 0,019 por chamada, então cabem as **duas opções por clique** (US$ 0,038).
7. **Interpretação (Haiku 5.5):** acertou o tipo em 29 de 30.

Limites:
- A amostra é pequena (IC de ±15 pontos).
- 74 das 146 reprovações vieram sem motivo marcado.

### Rodada 2: conserto de cor e remover (30/11, US$ 0,60)

Causas achadas olhando as imagens da rodada 1:

- **Remover:** o contorno do SAM pega só o objeto. A sombra na parede, o reflexo no piso e as pontas finas (prateleiras de arame do carrinho) ficam de fora, e o motor reconstrói um "fantasma" a partir delas. Aconteceu até com o Bria.
- **Cor:** o casamento de cor pela borda puxava o resultado em até −18% (o branco do teto virava cinza), porque a luz rebatida muda de verdade quando a cor muda. Além disso, o rodapé é fino demais para o motor perceber.

Consertos (`EDITAR_ROUND=2`, grava em `outputs-r2/` e `labels-r2.html`):

1. Remover usa uma máscara retangular em volta do objeto, com folga de 4% do lado curto da imagem (`removalMask`). O prompt pede que o padrão da parede ou do piso continue por cima.
2. Cor sem casamento de cor pela borda. Peça fina ganha 6 px de máscara. O prompt manda manter pendentes, hastes e móveis à frente da superfície.
3. Motor novo e grátis para cor, o **recolor** (`recolorInMask`): pinta a cor pedida dentro da máscara, multiplicada pelo sombreamento do render. Funciona muito bem em parede e teto. Em armário de vidro falha, porque pinta também o que está dentro.

Na primeira olhada, a TV (e16) e o carrinho (e18) somem limpos nos três motores. Na luminária (e20), o Seedream 5.5 duplicou a poltrona. Os rótulos cegos do dono estão pendentes.

### Bench de seleção (01/12, ~US$ 1,96)

Pedido do dono: a falha está no modo de seleção, então é preciso achar um método eficiente e preciso. O bench compara só a máscara, sem gerar imagem, nos 20 pedidos com alvo. Código em `tests/bench3/editar/selecao.test.ts`, página em `data/editar/selecao.html` (119 seleções, cegas).

| Método | Entrada | US$ por seleção | Tempo |
| --- | --- | ---: | ---: |
| SAM 3 (rodada 1) | alvo em inglês | 0,005 | ~3 s |
| SAM 3.1 | alvo em inglês | 0,01 | ~3 s |
| EVF-SAM2 + preencher furos | alvo em inglês | 0,005 | ~3 s |
| Sa2VA 8B (LLM multimodal + SAM 2) | alvo em inglês | 0,04 | ~9 s (2 min a frio) |
| Caixa do Gemini 2.5 Flash → SAM 2 | **pedido em português** | ~0,004 | ~3 s |
| Clique → SAM 2 | 1 a 3 cliques (simulados) | ~0,004 | ~3 s |

Achados de montagem:
- O Gemini, por esta API, devolve a máscara como tokens (`<seg_62>…`), não como PNG. Só a caixa dele é usável.
- O SAM 3.1 soma um texto padrão ("wheel") a ponto e caixa. Para clique e caixa, o certo é o SAM 2.
- Clique único em superfície com padrão (ladrilho, tapete listrado) pega uma peça só: o SAM 2 escolhe a menor parte. Na tela, isso pede "clique de novo para ampliar" ou escolher a maior das três máscaras.

Primeira olhada, antes dos rótulos:
- Em parede, TV e piso liso, os métodos dão praticamente a mesma máscara.
- A diferença aparece no rodapé (e11, todos ruins), no piso com tapete (e13, o Sa2VA pegou mais), no rack (e14, o SAM 3.1 voltou vazio) e no carrinho (e18, caixa e clique ruins).

#### Leitura das seleções (01/12, feita pelo Claude a pedido do dono)

Critério: a seleção está certa quando cobre a superfície ou o objeto inteiro do pedido, sem vazar para outro objeto e sem furos ou pontos soltos que estraguem a edição. Sombra de objeto a remover não conta aqui, porque nenhum método a pega e ela é resolvida por regra depois.

| Método | Certas | US$ | Tempo | Onde errou |
| --- | ---: | ---: | ---: | --- |
| **SAM 3, alvo escrito à mão** | **20/20** | 0,005 | ~3 s | nenhum (rodapé só razoável) |
| **SAM 3, alvo escrito pela IA (cadeia real do 3.0)** | **19/20** | 0,005 + Haiku | ~3 s | e14: "rattan cabinet doors" voltou vazio |
| SAM 3.1, alvo à mão | 19/20 | 0,01 | ~3 s | e14 vazio ("tv stand") |
| EVF-SAM2 | 14/20 | 0,005 | ~3 s | furos e pontos soltos (e06, e08, e13), vazou (e11, e12, e17) |
| Sa2VA 8B | 14/20 | 0,04 | ~9 s, 2 min a frio | pegou demais (e10, e13, e14, e17), vazou (e11), furos (e05) |
| Clique → SAM 2 | 9/20 | ~0,004 | ~3 s | pega uma peça só (ladrilho, listra do tapete, metade do quadro, vaso no lugar do rodapé) |
| Caixa do Gemini → SAM 2 | 6/20 | ~0,004 | ~3 s | dentro da caixa o SAM 2 escolhe o objeto errado (aparador no lugar do piso) |

**Conclusão:** em render, o SAM 3 por texto já seleciona certo. As falhas que apareceram no bench de edição não vinham do segmentador, mas de três coisas em volta dele:

1. **Remover sem sombra:** nenhum método pega a sombra e o reflexo. Resolve com a máscara retangular com folga da rodada 2.
2. **Alvo que o SAM não entende:** quando o texto é específico demais ("rattan cabinet doors"), ele volta vazio. Resolve com um degrau de reserva.
3. **Peça fina (rodapé):** todos ficam no limite. Resolve engrossando a máscara e mostrando a seleção antes de gerar.

**Candidatos para o 3.0:**
- **Seleção principal:** SAM 3 por texto, com o alvo escrito pelo Haiku a partir do pedido. US$ 0,005 e ~3 s.
- **Reserva automática** quando a máscara volta vazia ou com menos de 0,2% da imagem: EVF-SAM2 com o mesmo alvo (pegou o rack do e14), e depois o SAM 3 com o substantivo simples ("cabinet").
- **Regras por tipo de pedido:** remover usa retângulo com 4% de folga; peça fina ganha 6 px.
- **Mostrar a seleção antes de gerar,** com "ajustar" pelo pincel do app. A seleção custa US$ 0,005 e a geração ~US$ 0,02, então vale confirmar antes de gastar.

**Fora:**
- **Sa2VA:** custa 8× mais e vaza.
- **Caixa do Gemini → SAM 2:** acerta pouco.
- **Clique → SAM 2:** com um ponto só, pega peça em vez da superfície. Fica como ferramenta de correção, a testar com o SAM 3 em modo ponto sem o texto padrão.

### Bench do clique com SAM 3 (04/12, US$ 0,23)

Pendência da rodada acima: o clique com SAM 2 pega uma peça só, e faltava testar o SAM 3 por clique. Mesmos 20 pedidos e mesmos cliques simulados (`cases.ts`), métodos novos em `tests/bench3/editar/selecao.test.ts` (`click3`, `click3t`, `click3f`) e folhas lado a lado em `data/editar/selecao-sheet/` (fase `sheet`).

Achado de montagem: o `fal-ai/sam-3/image` aceita `prompt: ''`, ou seja, só o ponto, sem o texto padrão "wheel". Cada clique vai com `object_id` próprio.

Leitura do Claude, mesmo critério da rodada acima:

| Método | Certas | US$ | Onde errou |
| --- | ---: | ---: | --- |
| SAM 3 por texto (referência, 01/12) | 20/20 | 0,005 | — |
| **Clique + alvo em texto → SAM 3, só o que contém o clique** | **20/20** | 0,005 | em e12 e e13 fica só a parte clicada (a parede ao lado da coifa, o piso da cozinha); o resto pede mais um clique |
| Clique + alvo em texto → SAM 3 | 18/20 | 0,005 | e17 pegou também a planta da estante; e19 pegou o reflexo do quadro no espelho |
| Clique → SAM 2 | 4/20 limpas, mais 4 com pontos soltos pequenos | ~0,004 | uma peça só (ladrilho, listra do tapete, metade do quadro), vaso no lugar do rodapé |
| Clique → SAM 3, sem texto | 2/20 limpas, mais 4 com pontos soltos pequenos | 0,005 | o mesmo "uma peça só" do SAM 2 (e02, e05, e06, e17, e19), com mais pontos soltos na parede |

Tempo: 5–10 s com o fal aquecido; a primeira chamada fria levou ~40 s.

**Conclusão:**
- O ponto sozinho não resolve, nem com o SAM 3: em superfície com desenho ele escolhe uma peça.
- O que resolve é **juntar o clique com o alvo que a IA já escreve a partir do pedido**: o texto diz *o que* é ("potted plant", "floor") e o clique diz *qual*. O filtro é grátis: das máscaras que o SAM 3 devolve, ficam as que cobrem algum clique (folga de 1% do lado menor). Se nenhuma cobre, ficam todas.
- O e11 mostra a folga do método: os dois cliques caíram no vaso e na lixeira, não no rodapé, e mesmo assim saiu o rodapé, porque o texto manda.

**Implementado em 04/12 (nesta PR):** "clique para ajustar" no lugar do pincel como primeira opção. Quando a seleção automática pega coisa demais (duas plantas) ou de menos (falta o piso da cozinha), a pessoa clica no que quer, e a mesma chamada de US$ 0,005 refaz a seleção.
- `selectByClick` em `lib/edit3/segment.ts`: `point_prompts` em px, o filtro acima (`keepClicked`) e a reserva alvo → substantivo simples → só o ponto.
- Na rota `plan`, a ordem é: área desenhada > caixa do inserir > clique > texto. O clique não vale para inserir, porque o objeto ainda não existe.
- Na tela, "Não é isso" liga o **Clicar**, e cada clique confere de novo. Mais cliques somam mais objetos, e o pincel continua lá.
- Testes sem rede em `tests/edit3/click.test.ts`. Falta o smoke logado, por exemplo "pintar a parede do fundo" + um clique na parede certa.

### Rodada 3: a cadeia de seleção do 3.0 na edição (01/12, ~US$ 0,80)

Fluxo: alvo escrito pelo Haiku → SAM 3 → reserva (EVF-SAM2, usada só no e14) → regras por tipo (remover com retângulo e 4% de folga, peça fina com 6 px a mais, cor sem casamento de cor pela borda) → motor. Rodou nos 20 pedidos com alvo. Leitura do Claude, com o critério "entregaria ao cliente". Ficam pendentes os rótulos do dono (`labels-r3.html`).

| Tipo | MAI 2.7 Flash | Motor dedicado | Melhor por tipo |
| --- | ---: | --- | ---: |
| Piso e tapete (6) | 1/6 | **Seedream 5.5: 6/6** | 6/6 |
| Cor (5) | 1/5 (só o armário) | **Recolor grátis: 4/5** (falha no armário de vidro) | 5/5 |
| Amostra (4) | 2/4 | não rodou | 2/4 |
| Remover (5) | 2/5 | **Bria: 4/5** | 4/5 |
| **Total** | 6/20 | | **17/20 (85%)** |

Na rodada 1, os mesmos 20 casos davam 4/20 só com o Flash e 10/20 escolhendo o melhor motor de cada caso.

O que decide:
1. **O Flash inventa e duplica objetos quando edita uma área grande:**
   - banqueta embaixo da mesa (e01);
   - pernas de cadeira (e03);
   - pé da mesa (e04);
   - tubos do pendente (e07);
   - uma haste de pendente a mais (e09);
   - uma arandela (e12);
   - um interruptor (e17).

   O Seedream 5.5 não faz isso. No piso ele acertou os 6.
2. **Cor de parede, teto e rodapé não precisa de IA.** O recolor pinta mantendo a luz e acertou 4 de 5, inclusive o rodapé, que nenhum motor tinha feito. Marcenaria com vidro ou conteúdo (e10) vai para o Flash, que acertou o armário.
3. **Remover é do Bria** quando a máscara é o retângulo com folga: TV, carrinho, quadro e luminária saíram limpos. Ele falha quando o retângulo cobre outro objeto: na planta do e17, apagou junto o carrinho e deixou uma emenda vertical. Nesse caso o Flash removeu bem, mas inventou um interruptor.
4. **Amostra continua o ponto fraco.**
   - O Flash desmontou o rack do e14 em vez de trocar as portas.
   - No e12, o azulejo da amostra é parecido com o que já existia, e o teste não mostra muito.
   - Falta testar o Seedream 5.5 e o FLUX.2 nos casos de amostra, que foram os melhores na rodada 1.

**Roteamento proposto:**

| Pedido | Motor | Custo |
| --- | --- | ---: |
| Piso, tapete, revestimento | Seedream 5.5 | US$ 0,053 |
| Pintura de parede, teto, rodapé | Recolor | US$ 0 |
| Marcenaria e móvel | MAI 2.7 Flash | US$ 0,014 |
| Remover | Bria | US$ 0,04 |
| Inserir | MAI 2.7 Flash | US$ 0,014 |
| Luz e exposição | MAI 2.7 Flash, imagem inteira | US$ 0,019 |
| Amostra | FLUX.2 Pro Edit | US$ 0,06 |

**Amostra, fechada em 01/12 (US$ 0,37, casos e13–e15; o e12 ficou de fora porque a amostra é quase igual ao azulejo que já existe):**

| Caso | Flash | Seedream 5.5 | FLUX.2 Pro |
| --- | --- | --- | --- |
| e13 ladrilho no piso da cozinha | ✓ | ✗ não trocou | ✓ |
| e14 portas do rack em palhinha (já eram de palhinha) | ✗ desmontou o rack | ✓ manteve | ✓ manteve |
| e15 ladrilho no piso da sala | ✗ escala gigante | ✓ | ✓ |

O FLUX.2 foi o único com 3/3 e já tinha sido o melhor em amostra na rodada 1 (3/4). Com ele, o roteamento acerta **18/20** na leitura do Claude.

Atenção ao preço: com Seedream, FLUX.2 ou Bria, uma opção por clique cabe em 8 nodes (orçamento de ~US$ 0,052), mas duas não cabem. Ou o piso sai com uma opção só, ou o preço sobe para 10–12 nodes nesses tipos.

## 9. Ganhos rápidos, antes do 3.0

Nenhum deles depende do bench, e todos são grátis.

1. **Falhas de "Inserir" e de "seleção vazia": resolvido na [PR #350](https://github.com/viniciuspisoni/spacenode/pull/350).**
   - As máscaras brancas vinham, provavelmente, do "Selecionar tudo".
   - As pretas vinham do pincel, que herdava o Fluxo baixo do painel Máscaras.
   - Agora o editor confere a máscara antes de enviar.
2. **Pedido de luz no ambiente sem marcação:** em vez de rejeitar como `global_redesign`, oferecer o ajuste de exposição das ferramentas do Finalizar.
3. **Correção de exposição no resultado** (a mesma do Renderizar 3.0), já que o motor atual também escurece.

## 10. Decisões pendentes do dono

1. ~~Aprovar o desenho~~: **aprovado pelo dono em 02/12**. Canvas com as 4 telas (pedir, conferir a seleção, escolher entre 2 opções, pedido com amostra): https://claude.ai/artifact/PtUK7bywTKS5BwFpfTV1Xv (privado).

   **Preço pela régua nova (dono, 01/12):** margem acima de 80% no Essence anual, ou seja, custo máximo de US$ 0,005176 por node. Desperdício ×1,08, arredondado para cima de 5 em 5. Custo de cada caminho = Haiku (US$ 0,002) + SAM 3 (US$ 0,005) + motor.

   | Pedido | Motor e opções | Custo | Nodes |
   | --- | --- | ---: | ---: |
   | Pintura de parede, teto, rodapé · exposição | recolor / ajuste tonal | US$ 0 | **0** |
   | Marcenaria, móvel, inserir | MAI 2.7 Flash, 2 opções | US$ 0,034 | **10** |
   | Luz no ambiente | MAI 2.7 Flash 2K, 1 opção | ~US$ 0,046 | **10** |
   | Remover | Bria + Flash, 2 opções | US$ 0,061 | **15** |
   | Piso, tapete, revestimento | Seedream 5.5, 1 opção | US$ 0,060 | **15** |
   | Aplicar amostra | FLUX.2 Pro, 1 opção | US$ 0,067 | **15** |

   **Teste de redução de custo (02/12, US$ 0,08):**
   - **Remover só com o Bria (1 opção): 15 → 10 nodes, sem perda.** Na rodada 3, o Bria sozinho acertou 4/5, e o Flash como segunda opção não salvou nenhum caso a mais. O Flash vira o "Tentar de novo".
   - **Seedream 5.5 pela BytePlus direto** (`dola-seedream-5-5-261028`, ativado pelo dono em 02/12): **6/6 nos pisos, mesma qualidade da fal**, em 21–30 s. Pelo preço dos revendedores, sai ~US$ 0,028 por chamada, contra US$ 0,053 na fal. O valor real precisa ser conferido no faturamento da ModelArk. Com isso, piso e tapete custam **10 nodes com 1 opção** ou **15 com 2 opções**.
   - **FLUX.2 [dev] na amostra** (US$ 0,027, contra US$ 0,06 do Pro): reprovado. No e13 o ladrilho ficou menor e o verde mais claro; no e15 o verde desbotou e o sol no piso sumiu. A amostra fica no FLUX.2 Pro, a 15 nodes.

   **Preço FECHADO pelo dono em 02/12:**
   - pintura e exposição: 0;
   - móvel, marcenaria e inserir (Flash, 2 opções): 10;
   - luz: 10;
   - remover (Bria, 1 opção; "Tentar de novo" usa o Flash): 10;
   - **piso e tapete (Seedream 5.5 pela BytePlus, 1 opção): 10**;
   - amostra (FLUX.2 Pro, 1 opção): 15;
   - "Tentar de novo" custa o mesmo que o pedido.

   O canvas foi atualizado com esses preços.

   Antes dos cortes, o Editar ficava entre 0 e 15 nodes, abaixo do Rigel 3.0 (20) e no máximo igual ao Antares e ao Altair (15). Um preço único de 15 cobraria demais os pedidos simples. Como o botão já mostra o preço antes do clique, a proposta é cobrar por tipo de pedido. Piso com 2 opções sairia por 25 e por isso fica com 1.
2. **Preço único de 8 nodes** (hoje 18), ou outro valor.
3. **Margem:** régua do 3.0 (75% no Essence) ou a do V4 (80% sobre o Office).
4. **Duas opções por clique** também no Editar.
5. ~~Aprovar o bench~~: rodado em 30/11 (~US$ 17,4), resultado na seção 8.
6. **Motor e roteamento:** Flash como padrão, Seedream 5.5 em piso e Bria em remover.
7. **Antes de fechar:** consertar "cor" (máscara) e "remover" (máscara maior + apagador) e rodar só esses 10 casos de novo (~US$ 1).

## Fontes

- Dados de uso: `edit_v3_jobs` e `renders` em produção, consulta somente leitura de 30/11/2026.
- Custos e latências medidos: `tests/bench3/data/ledger.jsonl` e [BENCH-RENDERIZAR-3.md](BENCH-RENDERIZAR-3.md).
- Artificial Analysis, edição de imagem: [artificialanalysis.ai](https://artificialanalysis.ai/image/leaderboard/editing?open-weights=true); [llm-stats](https://llm-stats.com/leaderboards/best-ai-for-image-editing)
- Qwen-Image-Edit inpaint: [fal.ai](https://fal.ai/models/fal-ai/qwen-image-edit/inpaint)
- FLUX.2 na fal: [fal.ai/learn](https://fal.ai/learn/tools/flux-image-generation-api)
- SAM 3: [fal.ai/models/fal-ai/sam-3/image](https://fal.ai/models/fal-ai/sam-3/image), [SAM 3 RLE](https://fal.ai/models/fal-ai/sam-3/image-rle/llms.txt)
- Bria Eraser: [fal.ai](https://fal.ai/models/fal-ai/bria/eraser/llms.txt)
- GPT Image 2.6: [OpenAI](https://developers.openai.com/api/docs/models/gpt-image-2.6-flare)
- Preços de MAI, Seedream, Nano Banana e Anthropic: ver as fontes do [estudo do Renderizar](SPACENODE-3.0-RENDERIZAR.md#fontes).
