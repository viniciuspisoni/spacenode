# SpaceNode 3.0 — Blocos 3D

Módulo novo em 05/12/2026: foto de um objeto (móvel, louça, luminária, eletro,
planta) → bloco 3D pronto para o SketchUp, o Archicad e o Revit. Código em
`lib/blocos3d3`, rotas `/api/blocos3d3` (gerar, listar), `/api/blocos3d3/[jobId]`
(acompanhar e finalizar) e `/api/blocos3d3/read` (ler a foto), tela
`/app/blocos-3d-3`. Atrás de `BLOCOS3D3_ENABLED=1` **e** equipe interna
(`isInternalStaff`) até o bench e o ok do dono.

**Motor provisório.** Nenhuma geração paga foi feita para este módulo. O motor
de produção (Tripo H3.5) foi escolhido pelas saídas de exemplo públicas do fal
e pelos parâmetros da API; a troca, ou a confirmação, depende do bench abaixo,
que espera aprovação de custo.

## O que o usuário recebe

- **Uma foto basta** (a da frente). Esquerda, trás e direita são opcionais e
  melhoram as costas e os lados, pelo mesmo preço: **100 nodes**.
- Antes de cobrar, o servidor lê a foto (Gemini Flash, ~US$ 0,001): nome do
  bloco, categoria, classe IFC, materiais, medidas estimadas e um aviso quando
  a foto vai dar um bloco ruim (ambiente inteiro, vários objetos, objeto
  cortado, escura ou borrada, desenho em vez de foto), sem bloquear. O usuário
  pode corrigir nome, categoria e medidas antes de gerar.
- Pronto, a tela mostra o bloco apoiado no chão com sombra de contato e quatro
  vistas: **3D, Frente, Planta e Lateral** (as três últimas em câmera
  ortográfica, que é elevação de verdade). "Caixa de medidas" mostra a caixa
  envolvente.
- **Medidas e frente ajustáveis depois de pronto, de graça**: o usuário digita
  largura × profundidade × altura (o bloco é reescalado eixo a eixo no
  navegador) e "girar a frente ↻" gira em quartos de volta quando a vista
  Frente não mostra a frente do objeto. Vale para todos os arquivos baixados.
- Downloads montados no navegador (sem nova geração nem custo):

| Botão | Conteúdo |
|---|---|
| SketchUp | `.dae` (COLLADA, toda versão) + `.glb` (2025+, materiais PBR) + texturas + DXF 2D + LEIA-ME |
| Archicad e Revit | `.obj` + `.mtl` + texturas + `.ifc` (IFC 4) + DXF 2D + LEIA-ME |
| IFC 4 | só o `.ifc` |
| Símbolo 2D | `.dxf` com contorno em planta, frente e lateral, uma layer por vista |
| Render | `-render.glb` com 300 mil triângulos e texturas 4K |
| Tudo | todos os anteriores + SVG da planta |

- O clássico continua em `/app/blocos-3d?classico=1`. Para quem tem acesso ao
  3.0, `/app/blocos-3d` redireciona para o 3.0 (e um job v3 aberto pelo
  Histórico vai direto para `/app/blocos-3d-3?job=`).
- A tela nunca cita o motor nem o custo em US$ (regra do 3.0).
- A tela segue a identidade do 3.0 (a mesma do Dashboard e do Histórico):
  título grande, palco à esquerda, painel com seções numeradas à direita,
  downloads numa lista com hairline e a pílula para gerar e para "Baixar tudo".
  Estilos em `app/app/blocos-3d-3/Blocos3D.module.css`, escuro e claro.
- No visualizador, a roda do mouse rola a página; o zoom fica no Ctrl/⌘ + roda
  (e na pinça do trackpad).
- Falha: a tela só mostra as frases escritas por nós (`userFailureMessage` em
  `lib/blocos3d3/view.ts`); a mensagem crua do provedor fica no banco.

## O bloco canônico

Todo arquivo sai igual, qualquer que seja o motor:

- **Metros**, **Z para cima**, **frente para −Y** (quem olha a vista Frente vê
  a frente do objeto), **origem no chão, no centro da planta**.
- O GLB é gravado em Y para cima (convenção do glTF: frente para +Z), com os
  metadados em `extras.spacenode` (unidade, medidas, origem, fonte das
  medidas). O navegador grava os mesmos metadados quando o usuário ajusta.
- Duas versões: **leve** (20 mil triângulos, cor 2048 px, mapas 1024 px) para
  SketchUp, objeto GDL e família do Revit; **render** (300 mil triângulos, cor
  4096 px, mapas 2048 px). Simplificação com `meshoptimizer`.
- Fonte das medidas, nesta ordem: as que o usuário digitou → as do motor
  (Tripo com `auto_size` mede em metros) → a estimativa da leitura. A tela diz
  qual valeu e avisa quando as medidas pedidas deformam muito a proporção.

**Orientação por motor (`frontYawDeg` em `config.ts`).** O Tripo H3.5 com
`orientation: 'default'` entrega a frente para **+X**, não para +Z como manda
o glTF (2 de 2 saídas de exemplo, conferidas nas vistas): o servidor gira −90°.
Hunyuan e Meshy conferidos em +Z (0°). Os demais ficam em 0° até o bench
conferir. O botão "girar a frente" cobre o caso que escapar.

## Caminho de importação por programa

Conferido nas ajudas oficiais em 05/12/2026 e escrito no LEIA-ME de cada pacote.

| Programa | Caminho | Observação |
|---|---|---|
| SketchUp 2025+ | Arquivo > Importar > `.glb` | Vem com materiais PBR (Photoreal) |
| SketchUp, qualquer versão | Arquivo > Importar > COLLADA > `.dae` | Pasta `texturas` ao lado; "Mesclar faces coplanares" ligado; Suavizar arestas esconde a malha |
| Archicad 29 e 30 | Arquivo > Bibliotecas e Objetos > Importar OBJ como objeto GDL | Unidade metro, eixo Z para cima; entra na Biblioteca Inserida com texturas |
| Archicad (BIM) | Arquivo > Interoperabilidade > IFC > Mesclar | Classe e PredefinedType certos, cor por parte |
| Revit 2026 e 2027 | Família "Mobiliário métrico" > Inserir > Importar forma 3D > `.obj` | Salvar `.rfa` e carregar no projeto |
| Revit (BIM) | Inserir > Vincular IFC | |
| AutoCAD / 2D | `-2d.dxf` | Layers `<CAMADA>-PLANTA`, `-FRENTE`, `-LATERAL` |
| Twinmotion, D5, Enscape, Lumion, Blender | `-render.glb` | |

**IFC 4.** Uma entidade por bloco com a classe da categoria (`IfcFurniture`
com CHAIR/SOFA/TABLE/DESK/BED/SHELF, `IfcLightFixture`,
`IfcSanitaryTerminal`, `IfcElectricAppliance`, `IfcBuildingElementProxy`),
o tipo correspondente, `IfcTriangulatedFaceSet` em metros, FootPrint 2D e
cor por parte (k-means nas cores da textura: Archicad e Revit leem cor de IFC,
mas quase nenhum programa lê textura de IFC). As partes não recebem nome de
material: a ordem do k-means não casa com a lista lida da foto, e nome errado
numa tabela BIM é pior que neutro. Os IFCs dos exemplos abriram no `web-ifc`
(leitor independente) com schema, entidades, propriedades e malha certos.

## Motores (catálogo do fal, 05/12/2026)

52 endpoints image→3D no catálogo; os candidatos para objeto de arquitetura,
com o preço lido na página de cada um:

| Motor | Endpoint | US$ na configuração usada | Notas |
|---|---|---|---|
| **Tripo H3.5** (produção, provisório) | `tripo3d/h3.5/image-to-3d` e `/multiview-to-3d` | 0,50 (textura detailed) | Lançado no fal em 04/12. Mede em metros (`auto_size`), PBR, até 4 vistas pelo mesmo preço. Standard 0,40; extreme 0,60; geometria detailed +0,15 |
| Rodin Gen-2.5 | `fal-ai/hyper3d/rodin/v2.5` | 0,40 | Aceita `bbox_condition`: trava as proporções nas medidas do catálogo já na geração. HighPack +0,80 |
| Meshy T2.5 | `meshy/t2.5/image-to-3d` | 0,60 | Smart Topology (malha limpa, boa para SketchUp) |
| TRELLIS.2 | `fal-ai/trellis-2` | 0,30 (1024p) | Código aberto; 0,25 em 512p, 0,35 em 1536p |
| Hyper3D Low Poly | `hyper3d/lowpoly/image-to-3d` | 0,20 | Quads, ~8 mil faces: candidato para o "leve" direto do motor |
| Tripo P1 | `tripo3d/p1/image-to-3d` | 0,50 | Low-poly |
| Hunyuan 3D 3.6 | `hunyuan-3d/v3.6/image-to-3d` | 1,40 (2,00 multivista) | Referência de teto de qualidade; fora do `config.ts` |
| Meshy 6/7.1 | `meshy/v7.1/image-to-3d` | 1,20 com textura | Mais caro que o T2.5 sem ganho claro para objeto parado |
| Hitem3D 3.0 | `hitem3d/hi3d/v3.0/image-to-3d` | 2,10 a 9,10 | Caro demais para 100 nodes |

Preço na régua do 3.0 (`nodesForUsd`, margem bruta ≥ 80% no Essence anual, de
5 em 5 nodes): US$ 0,50 + leitura US$ 0,001 → **100 nodes**. Trocar de motor
recalcula sozinho (`blocos3d3NodesFor`).

## Arquitetura

- `POST /api/blocos3d3/read`: lê a foto (sem cobrar), devolve nome, categoria,
  medidas estimadas e aviso.
- `POST /api/blocos3d3`: valida fotos e medidas, **debita antes**
  (`consume_workspace_nodes`), sobe as fotos ao Storage e envia à fila do fal.
  Reusa a tabela `blocos3d_jobs` com `options.v = 3`: **sem migration**.
- `GET /api/blocos3d3/[jobId]`: acompanha a fila (fase: fila → gerando →
  finalizando). Pronto, um só pedido finaliza sob **lease**
  (`options.finalize_lease`, update condicional no PostgREST): baixa o GLB do
  motor, põe no eixo, gira a frente, mede, simplifica as duas versões,
  recomprime texturas e grava. GLB leve em `model_glb_key`, render em
  `options.result.detail_key`. Falha do motor ou do processamento →
  `refundNodes`, e a tela avisa que os nodes voltaram.
- A tela acompanha por um efeito ligado ao `activeJobId` (o usuário pode sair:
  o bloco continua sendo feito e aparece em "Seus blocos" e no Histórico).
- Exportadores próprios em `lib/blocos3d3/export` (DAE, OBJ, IFC, DXF, SVG) e
  malha em `lib/blocos3d3/mesh` (GLB lê e grava, eixo, escala, simplificação),
  sem dependência de three.js no servidor. Dependências novas: `fflate` (zip
  no navegador) e `meshoptimizer`.

## Testes

- `tests/blocos3d3.test.ts`: 20 testes (medidas, vistas, leitura da foto,
  saída do motor, eixo, medida que manda, pacotes, IFC, girar a frente, frente
  do Tripo em +X, reescala depois de pronto).
- `tests/blocos3d3-samples.test.ts`: roda o pipeline inteiro nas 10 saídas de
  exemplo (pula sem a pasta das amostras).
- QA no navegador com o fetch simulado: resultado, vistas, girar a frente,
  caixa de medidas, os 6 downloads, estados gerando/falha/vazio, tema claro e
  escuro.
- **Falta**: importar de verdade no SketchUp, no Archicad 30 e no Revit; uma
  geração paga de ponta a ponta.

## Bench proposto (espera aprovação: ~US$ 30)

Objetivo: escolher o motor de produção e conferir a orientação de cada um com
objetos de arquitetura, não com as amostras de jogo do fal.

- **12 objetos**, fotos escolhidas pelo dono (catálogo de fabricante ou
  celular): poltrona, cadeira, sofá, mesa, banqueta, cama, estante, luminária
  pendente, bacia sanitária, cuba, geladeira, planta em vaso. Seis deles com
  quatro vistas.
- Por objeto: Tripo H3.5 (0,50) + Rodin 2.5 com as medidas do catálogo (0,40)
  + Meshy T2.5 (0,60) + TRELLIS.2 (0,30) + Hyper3D Low Poly (0,20) =
  US$ 2,00 × 12 = **US$ 24,00**.
- Tripo H3.5 multivista nos 6 objetos com quatro vistas: **US$ 3,00**.
- Hunyuan 3.6 nos 2 objetos mais difíceis (luminária pendente e planta), como
  teto: **US$ 2,80**.
- Total **≈ US$ 29,80**.

O que medir: frente certa sem giro (`frontYawDeg` de cada motor), proporção
contra as medidas do catálogo, fidelidade da textura, como a versão de 20 mil
triângulos fica (silhueta, peças finas), tempo de fila, e a importação de um
vencedor no SketchUp 2025, no Archicad 30 e no Revit 2026. Página cega para o
dono comparar sem saber o motor, como no Clássicos 2.0.

## Para ligar

1. Bench aprovado e motor escolhido (`BLOCOS3D3_ENGINE` em `config.ts`).
2. Smoke pago de ponta a ponta em preview (uma foto e quatro fotos).
3. Importação conferida nos três programas.
4. `BLOCOS3D3_ENABLED=1` na Vercel (com a equipe interna primeiro) e, depois,
   abrir a todos tirando o `isInternalStaff` de `canUseBlocos3D3`.
