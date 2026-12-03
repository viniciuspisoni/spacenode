# Clássicos 2.0: Vega, Pulsar, Quasar e Orion na estrutura do 3.0

03/12/2026. Os nomes e os modelos dos motores clássicos não mudam. Muda o que vem
antes e depois da geração: **leitura, geração e conferência**, como no SpaceNode 3.0.

São duas branches, nenhuma commitada:

| Branch | Worktree | O que faz | Urgência |
|---|---|---|---|
| `fix/leitura-gemini-38` | `spacenode-leitura38` | Troca o modelo da leitura (briefing) e da auditoria de `gemini-2.5-flash`, já fora do ciclo de vida, para `gemini-3.8-flash` | **Alta**: a leitura do 3.0 (lança 07/12) usa o mesmo `lib/gemini.ts` |
| `feat/classicos-2` | `spacenode-classicos2` | Trava de cor e acabamento por superfície, correção de exposição e medida por superfície no render, atrás de flag e desligado sem env | Normal: precisa do A/B pago antes de abrir para os clientes |

## 1. Risco de descontinuação

| Uso | Modelo | Situação em 03/12/2026 | Ação |
|---|---|---|---|
| Leitura e auditoria (todos os motores e o 3.0) | `gemini-2.5-flash` | **Aposentado**: Vertex em 20/10/2026, API direta desligada em 01/12/2026. Ainda responde no Vertex, sem garantia | Trocar já pelo `gemini-3.8-flash` (branch da leitura). O Google indica esse substituto no Vertex; ele se aposenta a partir de 02/09/2027 |
| Vega | `gemini-3-pro-image` (Nano Banana Pro) | Lançado em 28/05/2026, aposentadoria em 28/05/2027 ou depois | Seguro por ~6 meses. Planejar a migração no 1º trimestre de 2027 |
| Pulsar | `gemini-3.1-flash-image` (Nano Banana 2) | Mesma janela do Vega. O Google já aponta o NB 2.1 como sucessor | Decidir se o Pulsar passa a rodar o NB 2.1, que hoje é o Altair do 3.0 |
| Quasar | `seedream-5-0-pro` (ModelArk e fal) | Sem aviso de descontinuação. A BytePlus avisa com ≥30 dias de antecedência | Nada agora |
| Orion | `gpt-image-2.5-flare` | Sem data de desligamento. A OpenAI recomenda esse modelo como substituto dos antigos. Já existe um 2.6 | Nada urgente. A troca pelo 2.6 só com bench |

Também ainda usam o `gemini-2.5-flash`, mas ficam fora destas branches:
- Nodi v2 (`lib/nodi/v2/llm.ts`, `NODI_V2_DEFAULT_MODEL`), que está com a flag desligada.
- A segmentação do Editar v2 (`lib/edit-v2/gemini-segment.ts`, `GEMINI_SEGMENT_MODEL`).

Fontes:
- [Vertex AI: versões e ciclo de vida dos modelos](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/learn/model-versions)
- [Gemini API: descontinuações](https://ai.google.dev/gemini-api/docs/deprecations)
- [OpenAI: descontinuações](https://developers.openai.com/api/docs/deprecations)
- [BytePlus ModelArk: aviso de descontinuação](https://ai.byteplus.com/ark/region:ap-southeast-1/docs/model-deprecation-notice) e [processo](https://docs.byteplus.com/en/docs/ModelArk/1350667)

### Custo da troca da leitura

O `gemini-3.8-flash` custa US$ 0,75 / US$ 3,75 por 1M de tokens, e o preço dobra em 01/01/2027. Leitura mais auditoria ficam em ~US$ 0,012–0,022 por render. Isso deixa o Vega 2K perto da régua de 80% de margem no Essence anual. A partir de janeiro, vale reavaliar a auditoria, que hoje só observa e não decide nada.

Latência medida: 9,3–12,3 s por leitura no Vertex global (o 2.5 levava 9,3–10,3 s). Por isso o teto do briefing no `/api/generate` passou de 15 para 20 s.

## 2. O que a telemetria mostra (auditoria semântica, 01/10–03/12)

O erro dominante dos clássicos é de **material**, não de câmera.

| Motor | Renders com material trocado | Superfícies trocadas |
|---|---|---|
| Vega | 69% | 36% |
| Pulsar | 92% | — |
| Orion | 98% | — |
| Quasar | 51% | — |

- Das superfícies trocadas, 55–83% eram **lisas no print e ganharam textura inventada**: veio, mármore, granilite, madeira.
- 7–30% eram **escuras e clarearam**.
- Geometria ruim, segundo o auditor, só em 1,3% dos renders do Vega. O geometry score dele é baixo (média 0,563), mas isso parece refletir a remoção das linhas do SketchUp, não câmera errada.

O prompt atual já pede para não inventar textura, e isso não basta.

## 3. O pipeline novo (`feat/classicos-2`)

Ele só entra em **preservação pura**: sem troca de material, sem amostra, sem refinamento e sem âncora. Nesse caso, qualquer mudança de cor ou de textura é desvio, não pedido do usuário.

1. **Leitura.** O briefing que já existe localiza cada superfície (`material_inventory[].region`). O código mede o miolo de cada região nos pixels do print (20% de margem por lado, porque a caixa da leitura é aproximada): paleta em hex com proporção (k-means), Lab mediano e energia de textura. Superfície com energia baixa é lisa.
2. **Geração com trava.** O prompt ganha um bloco `SURFACE COLOUR AND FINISH LOCK` com a cor medida de cada superfície e o acabamento ("liso: sem veio, sem grão, sem padrão novo; só o sombreado e o detalhe fino que uma foto mostra"). É a técnica que funcionou no bench do 3.0: a trava de cor levou os pixels claros de um piso escuro de 15–29% para 0–2%.
3. **Conferência.**
   - **Correção de exposição do 3.0** (`matchExposure`). Só clareia, de graça, e só quando a luz do print é preservada. No A/B cego do bench do 3.0, você preferiu a versão corrigida 16×6.
   - **Medida por superfície no render.** As mesmas medidas, região por região, gravadas no `generation_log`. **Só telemetria.**

Arquivos:
- `lib/ai/fidelity/surface-lock.ts`: medida, trava e medida no render.
- `lib/ai/fidelity/classic-v2.ts`: as chaves.
- `app/api/generate/route.ts`: a ligação.
- `tests/fidelity/surface-lock.test.ts`: 16 testes.

### Por que a conferência não refaz a geração

Calibração grátis de 03/12, com 224 renders do `tests/bench3` e 80 deles com o seu rótulo:

| Corte | Acusados entre aprovados | Acusados entre reprovados |
|---|---|---|
| ΔE>18 | 84% | 77% |
| ΔE>30 | 49% | 53% |
| ΔE>40 | 30% | 26% |

Nenhum limiar separa render aprovado de reprovado. O render desloca a câmera alguns pixels e a luz fotográfica muda a cor medida de toda superfície, então a régua de pixel contra o print não enxerga o que você reprova. No bench do 3.0, o juiz LLM também não enxergou (kappa ≤ 0).

Refazer por essa medida seria pagar outra geração por ruído. Por isso o modo `enforce` (refazer com a superfície nomeada) foi escrito, testado e **tirado**. A medida fica gravando para ser cruzada com sinal de uso real (download, refazer, apagar).

## 4. Chaves e ordem de ligar

```
CLASSIC_V2_ENGINES  ''  (desligado) | 'all' | 'vega,pulsar,quasar,orion'
CLASSIC_V2_SCOPE    'staff' (padrão: só a equipe) | 'all'
CLASSIC_V2_GATE     'shadow' (padrão: mede no render e grava) | 'off'
```

1. Merge da `fix/leitura-gemini-38`, de preferência antes ou junto de 07/12.
2. A/B pago (seção 5). Ele decide se a trava ajuda.
3. Merge da `feat/classicos-2` com `CLASSIC_V2_ENGINES=vega` e o escopo da equipe.
4. Uma semana de uso interno. Depois, `CLASSIC_V2_SCOPE=all` no Vega e, em seguida, nos outros motores.

Rollback: apagar `CLASSIC_V2_ENGINES`. Para a leitura: `GEMINI_TEXT_MODEL=gemini-2.5-flash` (enquanto o Vertex aceitar).

## 5. A/B pago (pendente de aprovação)

- **Desenho:** Vega v1 × Vega v2 nos 14 prints do bench, cego, com rótulo seu pela página `labels-page`.
- **Custo:** 28 renders × ~US$ 0,15 (Vega 2K pelo fal) ≈ **US$ 4–5**. Com Pulsar e Quasar junto, ≈ US$ 10.
- **Critério:** a v2 só vai para todos se ganhar no material **sem perder** em aparência. As suas notas do bench já mostram o risco oposto: "cara de desenho" e "linhas marcadas" são as reclamações mais frequentes, e uma trava de "superfície lisa" forte demais pode piorar isso. A frase da trava já foi suavizada por esse motivo.

## 6. Decisões suas

1. Commit e PR das duas branches. A da leitura é a urgente.
2. Aprovar o A/B pago (~US$ 4–5 só o Vega).
3. Pulsar → NB 2.1? Ele passaria a duplicar o Altair do 3.0.
4. Orion → GPT Image 2.6 Flare? Só com bench.
5. Planejar a migração do Vega antes de maio de 2027.
