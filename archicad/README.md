# SpaceNode para Archicad

Add-on nativo (C++ / API DevKit oficial / CMake) que renderiza **a vista 3D
atual do Archicad** com o **Renderizar 3.0** da SpaceNode. Mesmo produto da
extensão SketchUp (`sketchup/`): pareamento pelo navegador, catálogo, captura da
vista, upload assinado, leitura da vista, `/api/render3`, opções do Rigel,
recuperação do render e salvamento — numa paleta ancorável com a identidade
SpaceNode (Brand v2.0).

| | |
|---|---|
| **Alvo** | Archicad **30** · API DevKit **30.3000** (padrão). O 29 (DevKit 29.3100) segue disponível com `--ac 29`. |
| **Plataformas** | Windows x64 (VS 2022, toolset v143) · macOS (universal `x86_64` + `arm64`) |
| **Status** | Windows: `SpaceNode.apx` compila e linka com MSVC contra o DevKit 30 (dez/2026); núcleo, e2e por WinHTTP real e paleta passam nos testes. **Carregar no Archicad 30 depende do MDID real**: o Archicad licenciado (ou trial) recusa o MDID de desenvolvimento `1 / 1`. macOS: build validado no AC29 (out/2026); o AC30 Mac ainda não foi compilado. |
| **Motores** | Só o Renderizar 3.0 (Rigel, Antares, Altair, Sirius) — decisão do dono em 03/12/2026. Sem motores clássicos. |
| **Versão** | 1.0.0 (`config.json`) |

## Como funciona

```
Archicad ─ janela 3D ─┐
                      ▼
 Paleta (DG::Browser, HTML) ◀── eventos JSON ── Controller (core/) ── HTTPS ──▶ SpaceNode
        │  SpaceNode.post(JSON)      ▲                │                         /api/integrations/* · /api/render3/*
        └──────── comandos ──────────┘                ├─ ICapture  → Save 3D → PNG (Src/ArchicadCapture)
                                                      ├─ IShell    → abrir URL, pasta Imagens, arquivos
                                                      └─ ICredentialStore → Keychain / Credential Manager
```

1. **Conectar** — `POST /api/integrations/pair/start` (`platform:"archicad"`), o
   add-on abre `/integrations/pair` no navegador do sistema e mostra o código
   (RFC 8628, igual ao SketchUp). Polling em `/claim`; `deviceSecret` vai para o
   **Keychain (macOS) / Credential Manager (Windows)**, o access token fica só
   em memória e é renovado por `/refresh` (uma renovação por vez — o refresh
   token é de uso único no servidor).
2. **Catálogo** — `GET /api/integrations/catalog?platform=archicad` (v11). O
   painel usa só o bloco `render3`: motores com nome e preço do clique inteiro,
   as quatro luzes, as luminárias e o teto do texto. O bloco só vem para quem
   passa no `canUseRender3` (antes do lançamento, a equipe interna); sem ele a
   paleta diz que o 3.0 ainda não abriu nesta conta e oferece **Atualizar**.
   O botão mostra o custo real e bloqueia saldo insuficiente **antes** de
   capturar/enviar.
3. **Capturar** — `ACAPI_ProjectOperation_Save` com `API_SavePars_Picture`
   (`view2D=false`, sem destaque de seleção) grava a **janela 3D atual** em PNG:
   o que o usuário vê é o que a IA recebe. Janela atual não é 3D → erro claro +
   botão "Abrir janela 3D". PNG > 14 MB → recaptura em JPEG. Dimensões lidas do
   arquivo; aviso se o lado maior < 1024 px.
   **Testar captura 3D** funciona antes do pareamento: salva a vista localmente,
   informa as dimensões e remove o arquivo temporário, sem upload nem Nodes.
4. **Ler e gerar** — `POST /api/uploads/sign` (`area: render-source`) → `PUT`
   direto no bucket → `POST /api/render3/read {sourceKey}` (grátis: devolve o
   `inputUrl`, o tipo de projeto e as superfícies com nome, que a paleta mostra
   em "Leitura da vista") → `POST /api/render3` com `inputUrl`, `engine`,
   `light`, `fixtures`, `projectType` (o da leitura), `sceneText`
   ("Acrescentar à cena", limpo e cortado no teto do catálogo), `samples: []` e
   `client: {kind:"archicad", version}`. A mesma vista (mesmos bytes, mesma conta,
   até 45 min) reaproveita a leitura sem novo upload.
   Nenhum Node é cobrado antes do `/api/render3`. `402` → saldo; `502` com
   `refunded` → todas as opções falharam e os Nodes voltaram; `404` → 3.0 não
   liberado. Queda de rede **depois** do POST → o add-on espera o clique
   terminar e procura em `/api/renders/list` as linhas do 3.0 criadas depois do
   início (motores do `historyNames`, ids ainda não vistos) antes de dizer que falhou.
5. **Apresentar / salvar** — o resultado aparece na paleta. No **Rigel** saem
   duas opções lado a lado; escolher uma troca a imagem vigente (`chooseOption`),
   que é a que se salva. Se uma das opções falhar, a paleta mostra quantos Nodes
   voltaram. **Salvar imagem** grava em
   `Imagens/SpaceNode/spacenode-archicad-<data>-<id>.png` (valida que o download
   é mesmo imagem), **Mostrar na pasta**, **Abrir no navegador**, **Atualizar
   link** (URLs assinadas duram 1 h → `GET /render?id=`).

## Contrato de backend

Implementado em `app/api/integrations/*` + página `app/integrations/pair`, com a
mesma lógica das rotas do SketchUp (`lib/integrations/pairing.ts`, `account.ts`,
`catalog.ts`); o plugin Revit usa o mesmo contrato. Os dispositivos ficam em
`sketchup_devices`, com a coluna `platform`. A página de pareamento recebe
`?app=archicad` e o servidor recusa aprovar ali um código de outra plataforma.
O bloco `render3` do catálogo e as rotas `/api/render3/*` chegam com o
lançamento do 3.0 (`RENDER3_ENABLED`); antes disso, teste contra o servidor
local (abaixo). Testes do servidor: `tests/integrations/*.test.ts`.

| Chamada | Usa |
|---|---|
| `POST /api/integrations/pair/start` `{platform:"archicad", deviceName}` | → `{deviceId (uuid), deviceSecret, userCode, verificationUrl (mesmo host da API), expiresIn, pollInterval}` |
| `POST /api/integrations/pair/claim` `{deviceId, deviceSecret}` | → `{status:"pending"}` · `410` expirado · `{status:"ready", accessToken, expiresAt (epoch s), userEmail}` |
| `POST /api/integrations/pair/refresh` `{deviceId, deviceSecret}` | → `{accessToken, expiresAt}` · `401` = dispositivo revogado (o add-on esquece as credenciais) |
| `GET /api/integrations/session` | → `{user:{email}, balance:{totalBalance}, theme}` |
| `GET /api/integrations/catalog?platform=archicad` | `render3: {engines[{id,name,nodes,options}], defaults, lights, fixtures, resolution:"2k", historyNames, limits{sceneTextMax,…}}`, `i18n.en.render3` |
| `GET /api/integrations/render?id=` | → `{id, status, inputUrl, outputUrl, previewUrl, nodesCharged}` |
| `POST /api/render3/read` `{sourceKey}` | → `{inputUrl, width, height, readingOk, reading:{projectType, surfaces[{nome, material, surface, where}]}}` — não cobra |
| `POST /api/render3` | `{inputUrl, engine, light, fixtures, projectType, samples, sceneText, modelFacts?, client}` → `{outputs[{url, renderId, variant}], failed, nodesCharged, refunded, totalBalance}` |
| *existentes, com Bearer do dispositivo* | `POST /api/uploads/sign`, `PUT <uploadUrl>`, `GET /api/renders/list` |

Segurança do cliente: HTTPS obrigatório (HTTP só em `localhost`); `verificationUrl`
e URLs de upload/download/leitura são validadas (host/esquema) antes de abrir,
enviar ou repassar; o Bearer nunca acompanha redirects nem PUT/GET de URLs
assinadas; segredos nunca vão para eventos da UI nem para mensagens de erro; HTML
da paleta escapa todo texto vindo do servidor (inclusive nomes de superfície) e
só carrega imagem `https`.

## Estrutura

```
archicad/
├─ core/                 C++20 portátil, sem DevKit: Json, ApiClient, Generation (regras do 3.0), Controller
├─ platform/             mac/MacPlatform.mm (NSURLSession, Keychain, NSWorkspace) · win/WinPlatform.cpp (WinHTTP, Credential Manager)
├─ Src/                  só o que fala com o Archicad: AddOnMain, SpaceNodePalette (DG::Palette + DG::Browser), ArchicadCapture
├─ ui/panel.html         a interface (uma página; fonte Geist e logo inlinados no build)
├─ RINT/ RFIX/ RFIX.win/ recursos Graphisoft (.grc, ícone, MDID)
├─ tools/archicad.py     deps · test · build · package · install  (--ac 30 | 29)
├─ tools/gen_ui.py       ui/panel.html → RFIX/Images/SpaceNodePanel.html
├─ tests/                unit (core), e2e (HTTP real), ui (harness no navegador)
├─ CMakeLists.txt        espelha o template oficial GRAPHISOFT/archicad-addon-cmake
└─ config.json           nome, versão, copyright
```

## Build

Pré-requisitos: CMake ≥ 3.19; **Python ≥ 3.10** (as ferramentas de recursos da
Graphisoft exigem; use `--python`); Windows: Visual Studio 2022 (ou Build Tools)
+ toolset v143; macOS: Xcode ou Command Line Tools.

```bash
python archicad/tools/archicad.py deps       # baixa o DevKit 30.3000 (SHA-256 fixado) + archicad-addon-cmake-tools (commit fixado) em archicad/.deps/
python archicad/tools/archicad.py build      # → archicad/build/30/INT/RelWithDebInfo/SpaceNode.apx  (.bundle no macOS)
python archicad/tools/archicad.py package    # → archicad/dist/SpaceNode-Archicad-1.0.0-AC30-<WIN|MAC>.zip (+ .sha256)
python archicad/tools/archicad.py install    # copia ao lado do Archicad e imprime os passos do Gerenciador de Extensões
```

`--ac 29` em qualquer comando usa o Archicad 29. O DevKit não é versionado
(licença Graphisoft) — `deps` baixa do release oficial e confere o hash. Para
Windows: `ARCHICAD_CMAKE_GENERATOR` troca o gerador.

**MDID e distribuição.** O par `1 / 1` em [RFIX/AddOnFix.grc](RFIX/AddOnFix.grc)
é de desenvolvimento e **só carrega no Archicad em modo Demo** — que, por sua
vez, recusa a captura por `Save`. Para testar de verdade (licença ou trial) e
para distribuir: (1) cadastro gratuito de desenvolvedor em
<https://archicadapi.graphisoft.com> com o Graphisoft ID; (2) em *Profile ▸
Add-Ons*, gerar o **Local ID** do add-on "SpaceNode" (o site mostra também o
seu **Developer ID**); (3) trocar `1 / 1` em `AddOnFix.grc` por
`<Developer ID> / <Local ID>`; (4) `build` (e `build --release` para
distribuir); (5) macOS: `package --sign "Developer ID Application: …"` e
notarizar (o pacote sem identidade usa assinatura ad-hoc, só para teste local).

API de desenvolvimento/staging: `SPACENODE_API_URL=http://localhost:3000` (abra o
Archicad pelo terminal) ou `{"apiBaseUrl": "…"}` em
`%APPDATA%\SpaceNode\archicad.json` / `~/Library/Application Support/SpaceNode/archicad.json`.
Para o 3.0 antes do lançamento, o servidor local precisa de `RENDER3_ENABLED=1`
e de uma conta que passe no `canUseRender3`. O cofre de credenciais separa as
contas por URL da API.

## Testes sem Archicad

```bash
python archicad/tools/archicad.py test       # 32 testes / 409 checagens do núcleo
node archicad/tests/e2e/run.mjs              # fluxo completo por HTTP REAL contra um backend simulado (WinHTTP no Windows via CMake — CMAKE=<cmake.exe> se não estiver no PATH; NSURLSession no macOS)
node archicad/tests/ui/panel_test.mjs        # estados e comandos da paleta, PT/EN, custo, leitura, opções, devoluções, erros e escape de HTML (sem navegador)
python archicad/tests/ui/harness.py          # abre a UI no navegador com uma ponte falsa (#lowres #no3d #short #lost #expire #light #no3 #noread #refund #half)
cmake -S archicad/tests -B archicad/build/tests && cmake --build archicad/build/tests --config Release && ctest --test-dir archicad/build/tests -C Release   # núcleo, portátil
```

Cobrem: JSON/URL/imagem/datas; pareamento (feliz, código expirado, cancelamento,
`verificationUrl` de outro host rejeitada); renovação por expiração e por 401;
dispositivo revogado; regras do 3.0 (motor/luz/luminárias validados contra o
catálogo, texto limpo e cortado em caracteres, leitura com URL insegura
recusada, payload sem campos clássicos); geração (ordem sign→PUT→read→render3,
mesma vista reaproveita a leitura, bloqueios antes de cobrar, conta sem 3.0,
leitura ilegível, 402, todas as opções devolvidas, falha de upload sem cobrança,
queda de rede com as duas opções recuperadas e sem render recuperável); escolha
de opção; restaurar link; salvar (inclui download que não é imagem); desligar
abortando requisições em voo; e, no e2e, bytes enviados = bytes capturados,
bytes salvos = bytes da opção escolhida, nenhum token obsoleto reutilizado.
O teste automatizado da paleta usa o motor JavaScript do Node com um DOM mínimo;
ele verifica a lógica e o HTML gerado, mas não substitui a inspeção visual no
`DG::Browser` do Archicad.

## O que foi e o que não foi verificado

Verificado no Windows 11 (VS 2022 Build Tools 14.44, dez/2026): build completo
do `.apx` contra o DevKit 30.3000 (só o aviso `LNK4099` do PDB da Graphisoft);
núcleo com `/W4 /WX`; e2e por **WinHTTP real** (`WinPlatform.cpp` compilado
isolado); paleta na largura da paleta (380 px) com a ponte falsa: formulário,
leitura, duas opções, troca de opção, devolução parcial.

Verificado antes no macOS (out/2026, AC29): build do `.bundle` universal,
registro e carregamento do add-on em Demo, abertura/fechamento da paleta e
comunicação com o servidor até a recusa do pareamento.

**Não verificado:** carregar o add-on no Archicad 30 (precisa do MDID real), a
captura 3D nativa com licença, a geração completa contra o servidor e o build
Mac do AC30. A lista objetiva do que exige o aplicativo está em [TESTING.md](TESTING.md).

## Decisões e limites

- **Só o 3.0.** O painel não escolhe cena, ambiente nem resolução: a vista é
  lida no servidor, o usuário escolhe luz, luminárias, motor e um acréscimo em
  texto. O 3.0 sai sempre em 2K e o preço é do clique inteiro (o Rigel cobra
  uma vez pelas duas opções).
- **Sem amostras de material (`samples`) por enquanto.** O SketchUp liga
  texturas do modelo às superfícies lidas; no Archicad isso exige ler as
  texturas das superfícies pelo DevKit — segunda fase. Hoje `samples: []`.
- **Sem `modelFacts` (câmera/sol) e sem lote de vistas.** A semântica de
  `API_PerspPars.viewCone` (horizontal × vertical, unidade) e a leitura de vistas
  salvas do Navigator **não puderam ser comprovadas sem o Archicad**. Mandar um
  FOV errado pioraria o prompt; um lote cobraria Nodes por algo não validado. O
  encaixe existe (`CapturedView::facts` → `modelFacts` já é repassado ao
  `/api/render3`), falta só alimentar com valor comprovado.
- **Resolução da captura = tamanho da janela 3D.** `Save` grava o que a janela
  mostra; o painel avisa quando está pequena. Foto-render em alta (APIDo_PhotoRender)
  seria uma segunda etapa — é lento e não é WYSIWYG.
- **Modo Demo não permite a captura por `Save`.** O DevKit documenta essa
  restrição e o teste no Archicad 29 BRA build 3000 confirmou
  `APIERR_REFUSEDCMD`. A captura verifica `APIPROT_DEMO_MASK` antes do comando e
  mostra uma mensagem específica. Não há fallback de tela sem fidelidade
  comprovada; a imagem real exige licença ativa (ou trial) e MDID real.
- Idioma: PT-BR por padrão, EN quando o sistema está em inglês (rótulos de luz e
  luminárias vêm de `i18n.en.render3` do catálogo; o valor enviado à API é o id).
