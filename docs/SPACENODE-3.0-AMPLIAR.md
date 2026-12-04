# SpaceNode 3.0 — Ampliar

Decisão do dono em 04/12/2026, depois do bench pago de 03/12 (~US$ 4,8 de
US$ 8 aprovados). Código em `lib/upscale3`, rota `/api/upscale3`, tela
`/app/ampliar-3`. O bench (`tests/bench3/ampliar`) ficou fora do repositório,
como o do Editar.

## O que mudou para o usuário

- Uma escolha só: **2× ou 4×, 10 nodes os dois**. Hoje o clássico cobra 10 / 20.
- Saída até **8192 px** no lado maior, com o rótulo **4K** / **8K** na tela
  (limiares UHD pelo lado maior: 3840 e 7680 px). Um render 2K horizontal sai
  4096×2304 (4K) no 2× e 8192×4608 (8K) no 4×.
- As duas escalas aceitam até 4096 px de entrada. No 4×, acima de 2048 px a
  imagem é **reduzida antes para 2048 px** e sai com 8192 px: é o que leva os
  renders em retrato do 3.0 a 8K (Antares 1856×2320 → 6552×8192). Perde ~12%
  da resolução de origem antes de ampliar (decisão do dono, 04/12). A tela
  avisa quando isso acontece. Acima de 4096 px, as duas ficam desabilitadas.
- Foto, render e print saem em **JPEG q95** (o retrato 8K pesa 8,1 MB, não
  57,7 MB); planta e desenho técnico saem em **PNG**. A tela mostra o formato e
  o tamanho do arquivo. Ver "Formato da saída".
- Sem objetivo, modo, "Aprimorar" ou "Realçar". O servidor reconhece planta e
  desenho técnico sozinho e troca o motor por dentro, pelo mesmo preço.
- A imagem entra de quatro jeitos: clique, arrastar para qualquer ponto do
  palco (também por cima de uma imagem já carregada, para trocar), colar com
  Ctrl+V / ⌘V (o print vai direto da área de transferência) ou importar do
  Histórico.
- Sem saldo, o botão vira o bloco de "Faltam X nodes" com o caminho para os
  planos (`InsufficientNodesCta`), em vez de um "Sem nodes" apagado. Não há
  escala mais barata para oferecer: 2× e 4× custam o mesmo.
- Enquanto amplia, a tela avisa que costuma levar até 1 minuto. Depois, o
  comparador mostra "Carregando a imagem em tamanho real…" até o arquivo
  chegar: um 8K leva segundos até em localhost.
- O clássico continua em `/app/upscale?classico=1` (e o plugin do SketchUp
  segue em `/api/upscale`).

## Motores

| Uso | Motor | Custo | Por quê |
|---|---|---|---|
| tudo | Bria Increase Resolution (`bria/increase-resolution`) | US$ 0,04 fixo, ~10 s | Melhor fiel nas medidas e nos rótulos |
| desenho técnico puro | SeedVR2 (`fal-ai/seedvr/upscale/image`) | US$ 0,001/MP de saída, ~30 s | 2/2 nas plantas; o Bria deixa degraus nas diagonais |

- Planta só vai ao SeedVR2 enquanto o custo cabe nos 10 nodes (saída até
  ~51 MP). Acima disso segue no Bria.
- Se o SeedVR2 falhar, o Bria tenta. Falha final = estorno total.
- A saída é conferida: o SeedVR2 arredonda as medidas para múltiplos de 16 e a
  imagem é esticada de volta ao tamanho exato. Diferença acima de 3% falha e
  estorna, em vez de entregar uma imagem esticada.

Margem pela régua do Renderizar 3.0 (Essence anual, US$ 0,02588/node, mínimo
80%, de 5 em 5): Bria a 10 nodes = **~85%**; SeedVR2 no limite = ~80%.

## Bench (03/12/2026)

12 casos: 4 renders 3.0, 3 prints do SketchUp, 3 degradados com verdade de
campo (WhatsApp, JPEG ruim, reduzida), 2 plantas sintéticas. 9 motores, 111
saídas. Medidas na mediana:

| motor | PSNR verdade | F1 bordas | consistência dB | ΔE | aceite (Codex) |
|---|---|---|---|---|---|
| Topaz V2 (produção hoje) | 27,7 | 0,66 | 36,2 | 0,89 | **0/15** |
| Topaz V3 | 25,7 | 0,68 | 29,7 | 0,89 | 4/15 |
| **Bria SR** | **30,6** | **0,78** | **37,0** | **0,60** | **5/14** |
| SeedVR2 | 30,1 | 0,65 | 32,6 | 1,12 | 2/15 |
| Recraft Crisp | 27,7 | 0,67 | 37,1 | 1,46 | 1/7 |
| Real-ESRGAN | 27,3 | 0,64 | 35,2 | 1,72 | 4/15 |
| SeedVR2 ruído 0,35 | 29,3 | 0,64 | 31,0 | 1,34 | 2/15 |
| Bria Creative | 20,2 | 0,79 | 20,8 | 5,52 | 0/6 |
| Seedream 5.5 4K | — | — | 20,7 | 10,31 | 0/3 |

Por tipo, nos rótulos cegos do Codex (juiz de IA, uma nota por imagem):

- **Render 3.0:** Bria 4/6, os outros no máximo 1/6.
- **Print do SketchUp:** Topaz V3 3/4, mas ele pinta uma moldura escura de
  ~6 px em toda a borda (luminância 67–73 contra 120–150, medida em 3 casos).
  Real-ESRGAN 2/4, com desvio de cor. Bria 1/4.
- **Planta:** SeedVR2 2/2, Bria 0/2.
- **Foto muito comprimida:** ninguém de forma confiável. O Bria acentua os
  blocos do JPEG em manchas verdes, magenta e rosadas. Fica em aberto.
- **Realce** (Bria Creative, Seedream 5.5): 0 aceitos, re-renderizam a imagem.
- **Topaz V2 (produção):** inventa detalhe (riscos, nervuras, veios) em 9 de 15.

Limites conhecidos: Bria até 8192 px de saída e `desired_increase` tem que ir
número (string devolve 422); Recraft para em 4096 px e recusa entrada acima de
~4 MP; Seedream na ModelArk tem teto de 8.294.400 px.

## Smoke dos motores (04/12/2026, ~US$ 0,17)

Pelo código desta PR (`runUpscale3`, sem banco), com entradas do bench:

| caso | motor | saída | tempo | arquivo |
|---|---|---|---|---|
| render 2048×1152, 4× | Bria | 8192×4608 exato | 27 s | 39,8 MB |
| render 2048×1152, 2× | Bria | 4096×2304 exato | 16 s | 11,3 MB |
| print 4096×2304, 2× | Bria | 8192×4608 exato | 22 s | 33,4 MB |
| planta 1000×750, 4× | SeedVR2 | 4000×3008 → 4000×3000 ajustado | 48 s | 3,1 MB |
| retrato Antares 1856×2320, 4× | Bria (reduzido a 1638×2048) | 6552×8192 exato | 25 s | 60,5 MB |

A classe da origem mandou as 2 plantas do bench para o SeedVR2 e as outras 10
imagens para o Bria. Nenhuma saída com moldura na borda. Esses arquivos são o
PNG do motor; o 8K em PNG pesa de 33 a 60 MB, o que levou à entrega em JPEG
(abaixo).

## Formato da saída: JPEG q95 para foto, PNG para planta (dono, 04/12/2026)

Os motores devolvem PNG. Foto, render e print são recomprimidos no servidor em
JPEG q95, cor cheia (4:4:4), mozjpeg (`UPSCALE3_JPEG` em `lib/upscale3/config`).
Desenho técnico fica em PNG: o JPEG borra traço fino. Vale pela classe da
origem: planta que cai no Bria continua PNG. A recompressão é nossa, e não o
`output_type: 'jpeg'` do Bria, porque o JPEG padrão do fornecedor perdia cor
(`lib/upscale/MEDICOES.md` §1). Se só a recompressão falhar, entrega o PNG do
motor em vez de estornar.

Medição que decidiu, sem custo, sobre as saídas do smoke:

| saída | PNG | JPEG q92 | JPEG q95 | PSNR q95 | ΔE76 médio q95 |
|---|---|---|---|---|---|
| render 8192×4608 | 37,9 MB | 3,6 MB | 5,2 MB | 47,4 dB | 0,74 |
| retrato 6552×8192 | 57,7 MB | 5,5 MB | 8,1 MB | 46,8 dB | 0,77 |
| print 8192×4608 | 31,8 MB | 3,2 MB | 4,6 MB | 47,6 dB | 0,55 |
| render 4096×2304 | 10,8 MB | 1,2 MB | 1,7 MB | 46,4 dB | 0,79 |

O JPEG q95 fica com ~14% do tamanho e a diferença não se vê (ΔE abaixo de 1),
mas não é zero.

Smoke pago pelo caminho final (US$ 0,04): retrato do Antares em 4× →
6552×8192 em JPEG 4:4:4, **8,1 MB** (PNG do motor: 57,7 MB), 24,7 s no total,
7,8 s de recompressão + re-hospedagem medidos daqui (na Vercel o envio ao fal
deve ser mais rápido e a codificação, talvez mais lenta: conferir
`encode_ms` no `upscale_meta`). PSNR contra o PNG do smoke anterior: 46,8 dB.
No recorte em tamanho real (torneira, pano, bancada) os dois não se distinguem.

Teste do dono (04/12, 2× de um render 2048×954): o storage do fal devolveu
502 na re-hospedagem do JPEG e a reserva entregou o PNG de 11,6 MB. O mesmo
arquivo, refeito logo depois, deu JPEG de 2,75 MB em 1,1 s e subiu 4 de 4
vezes. Desde então todo upload no fal (origem e entrega) repete até 3 vezes
em erro passageiro (5xx, 408, 429, rede), e o `upscale_meta` grava
`upload_tries` e `encode_error` (o motivo, quando cai no PNG).

## No ar

1. 04/12: `UPSCALE3_ENABLED=1` na Vercel (Production), aberto só para a equipe
   (PR #402; reenvio no fal na #404).
2. 04/12: smoke em produção, 2× de 1376×768 → 2752×1536 em JPEG de 0,88 MB
   (PNG do motor: 5,4 MB), 8,1 s no total, 2,4 s de recompressão + envio na
   Vercel, 10 nodes, sem reserva.
3. 04/12: **aberto a todo usuário logado** (dono: "abra o Ampliar 3.0 para
   todos"). O portão de equipe saiu de `lib/upscale3/access.ts`, como a PR #370
   faz com o Renderizar 3.0. O menu Ampliar e o botão "Ampliar" do Histórico
   levam todos ao 3.0; o clássico segue em `/app/upscale?classico=1` e o plugin
   do SketchUp, em `/api/upscale`.

Para tirar do ar sem deploy: apagar `UPSCALE3_ENABLED` na Vercel (Production) e
redeployar. A página some, `/api/upscale3` responde 404 e o menu volta ao
clássico.
