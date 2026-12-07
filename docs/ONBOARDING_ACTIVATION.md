# Onboarding interativo — 13/10/2026

> **Atualização de 07/12/2026 — "Como usar" 3.0.** A introdução de duas etapas
> descrita logo abaixo foi substituída por um passo a passo com caixinhas sobre
> a tela real. Destinos, eventos e a gravação de `onboarding_completed_at`
> continuam; o que mudou está na seção [Como usar 3.0](#como-usar-30--07122026).
> No mesmo dia, modelo 3D e foto passaram a abrir o **Renderizar 3.0**, com um
> guia da primeira imagem próprio; ver
> [Primeira imagem no Renderizar 3.0](#primeira-imagem-no-renderizar-30--07122026).

## Caminho até primeiro valor

A introdução do primeiro acesso tem duas etapas: escolher o ponto de partida e preparar uma imagem do próprio projeto. O comparador usa o par demonstrativo já existente em `public/demo-sketch.jpg` e `public/demo-render.jpg`; ele é identificado como exemplo, nunca como resultado da pessoa.

| Entrada escolhida | Destino | Próxima ação |
| --- | --- | --- |
| Modelo 3D | `/app/renderizar-3?onboarding=model` (até 07/12: `/app/generate?onboarding=model#guia`) | Exportar uma vista limpa e escolher a imagem. |
| Render existente | `/app/editar?onboarding=1` | Abrir o render e escolher uma mudança específica. |
| Foto do projeto | `/app/renderizar-3?onboarding=photo` (até 07/12: `/app/generate?onboarding=photo#guia`) | Escolher uma foto nítida do espaço. |

Com `RENDER3_ENABLED` desligado, modelo e foto voltam aos destinos do Renderizar
clássico (`onboardingHref` em `lib/onboarding.ts`).

A lista de preparação é opcional. Fechar ou pular permite continuar na plataforma. O item **Como usar** reinicia a introdução pelo dashboard. Um cartão de início permanece no dashboard enquanto não houver resultados concluídos; o tour dispensado não elimina esse caminho.

O guia de Renderizar acompanha o estado real: referência → configuração → geração → comparação. Seus botões abrem o seletor de imagem e o painel de luz. Ele mostra o custo atual em Nodes e nunca dispara uma geração automaticamente. A preferência de dispensar o guia é separada por conta no navegador. O guia do Editar aparece apenas nos links de onboarding e cobre as versões atual e legadas do editor.

### Interações adicionadas em 14/10/2026

- **Explorar com um exemplo:** carrega a referência pública `demo-sketch.jpg` no mesmo painel, sem upload ou geração. Enquanto essa referência está ativa, o CTA pede uma imagem própria e o handler de geração também bloqueia a operação. O exemplo não emite `render_reference_selected`. Um arquivo escolhido durante o carregamento cancela o exemplo; falha ao carregar permite tentar novamente ou enviar o projeto.
- **Objetivo opcional:** apresentar o projeto, explorar a luz ou estudar um material. A escolha registra apenas uma intenção em `cta_clicked`, sem alterar configuração, motor, resolução ou saldo. Cada orientação abre o controle correspondente e leva o foco ao painel, inclusive no celular.
- **Conferir configuração e custo:** uma seção recolhível reflete os valores reais de cena, luz, materiais, motor, resolução e Nodes. Cada linha abre o ajuste correspondente. Não há preset que substitua escolhas anteriores.
- **Comparação orientada:** lista opcional de proporções, materiais/luz e adequação à tarefa. Ela reinicia por resultado, não grava feedback e não libera oferta. A pergunta, as opções, o momento e a elegibilidade de `RenderFeedback` permanecem iguais.
- **Reabrir e trocar:** o guia pode ser reaberto na própria tela. O seletor de arquivo permanece montado; trocar imagem abre diretamente o seletor e cancelar mantém a referência atual. Limpar o valor do input permite selecionar novamente o mesmo arquivo.

Os vídeos existentes continuam disponíveis. A hipótese desta rodada é reduzir dúvidas antes da primeira geração com um projeto real; uso do exemplo, objetivo escolhido e lista marcada não são evidência de primeiro valor.

`profiles.onboarding_completed_at` continua significando introdução vista ou dispensada. A gravação usa o usuário autenticado, mantém o filtro de propriedade e só emite `onboarding_completed` depois de uma gravação confirmada. Isso não significa primeiro valor.

## Resultado, ajuda e assinatura

A conclusão técnica mantém comparação, download e ações sobre a imagem. A avaliação existente pergunta se o render serviu ao projeto e salva a resposta no endpoint autenticado de `render_feedback`.

- **Sem resposta:** utilidade desconhecida; o convite contextual de assinatura não aparece.
- **Ainda não:** mostra orientação por motivo. Materiais, luz e outros ajustes podem abrir a mesma imagem no Editar. Geometria pede revisão da referência e comparação antes de outra geração.
- **Sim, salvo:** abre os próximos passos. A alteração de 25/10 prepara um convite mensal ao Essence sem exigir a resposta de frequência. Uso explicitamente pontual dispensa o convite. Pagantes e membros de workspace compartilhado continuam inelegíveis. A política anterior de 15/10 exigia a escolha de uso mensal; os dados dessas versões devem ficar separados.
- **Falha ao salvar:** mostra erro e preserva a última resposta salva; não trata uma resposta não confirmada como utilidade.

A oferta lê preço e Nodes de `lib/plans.ts`. A estimativa de imagens usa o custo da configuração atual, com a indicação de que motor e resolução alteram consumo. O botão encaminha a `/app/billing?plan=essence&billing=monthly`; não inicia checkout nem pagamento automaticamente. Fechar a oferta continua possível. Os controles de saldo insuficiente continuam disponíveis quando uma operação exige mais Nodes do que o saldo.

## Retomada e continuidade — 15/10/2026

Uma referência própria em JPG, PNG ou WebP é guardada com configuração, materiais, referências de materiais já enviadas, orientação escrita e objetivo. O arquivo permanece no navegador, sem upload automático. Há um rascunho por conta por navegador, com validade de sete dias e limpeza de vencidos na visita seguinte. O exemplo de exploração e o motor interno Orion não geram rascunho. Formatos convertidos usam o mesmo JPEG que a geração receberia.

O cartão de retomada aparece em Renderizar e no dashboard, inclusive para quem já gerou antes. O link do dashboard pede restauração explícita por `?resume=1`. Restaurar não inicia geração nem altera motor/resolução silenciosamente. Configurações inválidas, versões incompatíveis e dados de outra conta são recusados. A chave React da tela também inclui o usuário autenticado para não reaproveitar estado entre contas.

Uma imagem recém-selecionada, um render aberto pelo histórico, `?source=` e um handoff do assistente têm prioridade sobre o rascunho. Ajustes são guardados com debounce e tentativa de gravação ao sair/ocultar a página. O status só confirma salvamento depois do término da transação. Navegação muito rápida ou fechamento forçado podem interromper a última gravação; o aviso de salvamento permanece até confirmação. Armazenamento bloqueado ou cheio mostra aviso e mantém a geração disponível. O arquivo pode ser removido pelo navegador ou pelo usuário; não há sincronização entre dispositivos.

Após uma geração bem-sucedida, o rascunho daquela tentativa é removido. Escritas e remoções são ordenadas, e a remoção exige o ID esperado para preservar outro rascunho mais novo. Um erro de geração conserva o rascunho. O descarte manual fica disponível antes de retomar.

Após utilidade positiva salva, o usuário pode ajustar a mesma imagem ou preparar outra. Preparar outra apenas abre o seletor; cancelar mantém o resultado. A pergunta opcional de continuidade tem três respostas: só neste projeto, em projetos todo mês, ainda não sei. Na alteração de 25/10, a pergunta personaliza o convite, sem ser um requisito; a resposta só neste projeto o oculta, inclusive ao recarregar. Essa preferência fica localmente por render e gera um evento de intenção; não substitui feedback de utilidade, checkout ou pagamento.

### Medição da nova versão

O evento existente `cta_clicked` registra `onboarding_step_viewed`, com fase (`upload`, `configure`, `generating`, `done`), origem e `flow_version=2026-10-15`; registra também disponibilidade, retomada, descarte e escolhas de continuidade. Nenhum evento contém arquivo, nome de arquivo, imagem, material ou texto de orientação. O exemplo não entra na sequência de etapas reais. A exposição é deduplicada por tentativa/fase na sessão; uma nova visita pode emitir nova exposição.

Para investigar abandono, reunir as mesmas contas por origem e coorte, deduplicar exposição por conta/tentativa e observar a etapa seguinte numa janela definida. Sessão incompleta ou sem resposta continua desconhecida; não equivale a rejeição. Reconciliar geração com eventos do servidor e utilidade com feedback autenticado. Esta entrega instrumenta a observação, sem afirmar taxas de abandono ou ganho de conversão. A pergunta, opções, salvamento e elegibilidade do feedback de utilidade permanecem iguais; a política da oferta mudou nesta versão e deve ser distinguida em comparações.

Verificação em 15/10: TypeScript aprovado, 37 testes aprovados e ESLint sem erros (quatro avisos preexistentes de imagens). Doze cenários de navegador, com IndexedDB real, verificaram restauração após recarregar, alteração persistida, dashboard, isolamento entre contas, indisponibilidade/recuperação do armazenamento, exemplo descartável, descarte manual, limpeza após geração simulada, oferta pontual/desconhecida/mensal, inelegibilidade, prioridade do histórico, eventos por fase e tela de 390 px. No Safari, cancelar a próxima imagem preservou o resultado; um arquivo público escolhido no seletor foi recuperado após recarregar. Autenticação, upload, geração e feedback foram simulados na prévia; nenhum fornecedor de imagens ou pagamento real foi chamado.

## Vídeos

Dois MP4 H.264, 1280×720, com legendas incorporadas e arquivos WebVTT:

- `public/onboarding/first-image.mp4`: 60 segundos, exemplo de uma fachada configurada na plataforma: referência → exterior → cena residencial → Golden Hour → materiais originais → intenção → saída 2K → conferência de custo.
- `public/onboarding/review-result.mp4`: 14 segundos, comparação → feedback → ajuste ou continuidade.

O primeiro vídeo foi atualizado em 13/10/2026 a pedido de Vinícius. Usa capturas da interface em produção com a vista demonstrativa `public/demo-sketch.jpg` realmente carregada. A sequência seleciona Exterior, Residencial / Fachada Residencial, Golden Hour, materiais sem alterações, uma orientação escrita e Vega 2K. O custo observado era 20 Nodes; o vídeo explica que motor e resolução alteram consumo. Termina com o botão Gerar render habilitado, antes de iniciar uma geração paga. Não apresenta resultado novo nem depoimento de cliente. Os recortes preservam os controles e suas seleções, com destaques visuais para orientar a atenção; omitem nome e saldo da conta.

O vídeo de avaliação continua usando o par de imagens demonstrativas com cartelas de orientação. Ambos são legendados e sem locução. O vídeo de configuração está disponível tanto ao escolher a referência quanto durante a configuração. Só é carregado depois da escolha de assistir, não tem autoplay e é removido ao fechar a introdução.

Reconstrução, com Pillow, ffmpeg e uma fonte TrueType via `--font`:

- `scripts/build-onboarding-case-video.py`, usando os recortes em `docs/onboarding-video/facade/`, para a configuração.
- `scripts/build-onboarding-clips.py`, para a avaliação. Esse script preserva o vídeo de configuração e sua entrada no manifesto.

## Medição

A introdução e os vídeos usam o evento existente `cta_clicked`, com valores de `cta` para início, escolha de entrada, primeira ação, comparador, abertura, reprodução e término do vídeo. Não há novo tipo de evento nem migração de banco.

| Evidência | Fonte | Interpretação |
| --- | --- | --- |
| Introdução vista | `onboarding_completed`, com outcome | Exposição à orientação. |
| Escolha e início de ação | `cta_clicked` | Intenção de uso; não prova geração nem utilidade. |
| Geração concluída | `generation_completed` / `first_generation`, emitidos pela API | Resultado técnico. |
| Render considerado útil | `render_feedback.useful = true` | Resposta positiva explícita. |
| Resposta negativa | `render_feedback.useful = false` | Resultado ainda sem utilidade para a pessoa. |
| Sem avaliação | Ausência de resposta | Utilidade desconhecida. |
| Oferta vista | `plans_viewed`, surface `render_result` | Oferta exibida após confirmação de utilidade. |
| Assinatura paga | Primeira fatura positiva vinculada à assinatura, conciliada pelo fluxo existente | Conversão paga; clique, checkout aberto e compra avulsa são diferentes. |

Experimento prioritário: comparar a proporção de novas contas externas com resultado útil confirmado em sete dias, antes e depois da atualização, declarando maturação, origem e limitações. Acompanhar também resposta à pergunta de utilidade, tempo até resultado, assinatura paga e retorno. Sem grupo comparável ou volume suficiente, relatar resultado observado e pesquisa qualitativa, sem atribuir causalidade.

## Convite após resultado útil — alteração de 25/10/2026

O cartão do Essence aparece após feedback positivo salvo, para conta gratuita que paga a própria conta, sem exigir uma segunda resposta. A copy explica que o plano é para uso em projetos todos os meses. O preço mensal e os Nodes vêm de `lib/plans.ts`; acúmulo usa a regra central do app. Não há desconto, prazo promocional ou alteração de preço nesta mudança.

A chamada principal fica logo após preço/Nodes. A estimativa usa o custo da configuração atual e é identificada como estimativa; no resultado de um ajuste, mostra ajustes, não quantidade de imagens novas. Custo inválido ou superior ao saldo do plano não produz estimativa. A saída Continuar sem assinar preserva acesso ao projeto e a dispensa na sessão daquele render. Downloads e ajuda continuam independentes do convite.

O link leva a `/app/billing?from=render_result&plan=essence&billing=monthly#plan-essence`. A página destaca Essence para uma conta elegível e mostra a confirmação mensal antes do botão de assinatura. Essa origem nunca retoma checkout automaticamente, mesmo se `resume=1` for acrescentado à URL. A retomada explícita de quem veio da landing permanece separada. Nenhuma assinatura ou cobrança é criada por carregar resultado, feedback ou página de planos.

Telemetria da versão `2026-10-25`: a pergunta de utilidade emite `cta_clicked/cta=render_feedback_prompt_viewed` quando pelo menos metade do texto está no viewport e o documento está visível. O cartão segue o mesmo critério para `plans_viewed/surface=render_result`. Ambos incluem apenas render_id, tipo render/edit, elegibilidade do convite e versão. A dispensa e o clique de continuação têm eventos próprios. Sem IntersectionObserver, a interface continua disponível mas não inventa exposição.

Contar contas/renders distintos e separar as políticas de 15/10 e 25/10; montagens/reaberturas podem emitir exposições adicionais. Conservar utilidade positiva, negativa e desconhecida, e distinguir taxa de resposta de taxa de valor. O feedback autenticado existente continua sendo a evidência de utilidade, com as limitações de edição do histórico. Entrada na cobrança e checkout aberto não confirmam pagamento: conciliar a primeira fatura positiva de assinatura antes de relatar conversão paga. Esta alteração não resolve, por si só, acesso à conciliação financeira ou demais lacunas do Nodi.

## Verificação desta implementação

- Checagem TypeScript aprovada.
- 29 testes de rotas de onboarding, políticas de oferta, endpoint de avaliação e catálogo do funil aprovados.
- 20 verificações de navegador em componentes reais, com autenticação, navegação e respostas da API simuladas na prévia: os três caminhos, reabertura, Escape, vídeo, celular, estados positivo/negativo/desconhecido e erro de gravação.
- Banco conectado: coluna existente e políticas de SELECT/UPDATE de `profiles` conferidas por consulta somente de metadados. Nenhuma alteração de schema ou escrita em contas de clientes.
- MP4: duração, dimensões e ausência de faixa de áudio verificadas.
- Atualização do vídeo em 13/10: TypeScript e os mesmos 29 testes aprovados; 9 verificações adicionais de navegador confirmaram acesso nas fases de referência e configuração, reprodução decodificada em 1280×720 com duração de 60 segundos, legendas e capa corretas, ausência de autoplay, fechamento do player, layout sem overflow e preservação do vídeo de avaliação. A interface foi verificada em prévia com os componentes reais; as capturas do caso foram feitas na plataforma em produção.
- Interações de 14/10: TypeScript e os mesmos 29 testes aprovados; ESLint sem erros (quatro avisos preexistentes de imagens). Sete cenários de navegador com `GenerateClient` real verificaram exemplo sem geração/upload, mudança de iluminação refletida no resumo, escolha e cancelamento de arquivo no Safari, falha e recuperação do exemplo, objetivo de materiais com foco no painel, celular de 390 px sem overflow e checklist sem aprovação ou oferta. A reabertura manteve o objetivo na sessão. Serviços e autenticação simulados; nenhum render pago.
- Build de produção com webpack aprovado. O Turbopack local rejeita o compartilhamento de dependências por link entre checkouts; o código compila com dependências normais e webpack. As variáveis públicas necessárias à pré-renderização foram fornecidas só ao processo de build.

A prévia verifica interfaces e contratos com respostas de exemplo. Não cria uma geração paga, sessão OAuth ou compra real e não comprova ganho de conversão; essa leitura depende das coortes após a publicação.

## Ajuste guiado após “Ainda não” — 19/10/2026

O link de recuperação transporta apenas o id do render e um motivo conhecido.
A página autentica e carrega a saída persistida do próprio usuário. URLs enviadas
junto de um link de recuperação não substituem essa imagem. Vídeo, ampliação,
teste interno e render incompleto não são elegíveis.

- Luz: sugestões editáveis para luz natural, clarear, suavizar ou aquecer.
- Materiais: superfície/seleção e descrição/amostra preparam o pedido real.
  Preparar é opcional: o usuário também pode escrever diretamente no editor.
- Geometria: comparação entre entrada e saída, checklist local e retorno à
  revisão no Renderizar. Se a configuração antiga não puder ser restaurada,
  a referência original continua disponível pelo parâmetro source. Nenhuma
  geração é iniciada pelo link ou pelo checklist.
- Outros motivos: orientação para um ajuste por vez, com pedido livre.

Os editores V4 (produção) e V3 mostram uma revisão antes da execução: ação,
pedido, área/amostra, configurações de precisão e custo vigente em Nodes.
Cancelar não envia a edição. No V3, a cotação precisa corresponder ao pedido
atual; uma cotação antiga não autoriza a confirmação. No V4, o preço vem do
servidor, pelo mesmo catálogo da execução. No fluxo guiado, a expansão automática
de área começa desligada; se o usuário a habilitar, a revisão informa isso.
O V4 também usa trava síncrona contra duplo envio. Uma nova imagem encerra a
associação da recuperação. No celular, o V4 guiado dispõe imagem e controles
em sequência, com rolagem; os demais acessos mantêm a apresentação existente.

Após uma edição bem-sucedida com job persistido, a pergunta continua exatamente
“Este render serviu para o seu projeto?”, com Sim / Ainda não e motivos opcionais.
A avaliação original em render_feedback permanece intacta. O endpoint autenticado
`/api/renders/:renderId/recovery/:jobId/feedback` verifica dono, conclusão e a
cadeia de imagens entre render e edição (até os 100 jobs concluídos mais recentes
desse dono desde o render). Jobs de outra pessoa, sem saída ou sem vínculo são
recusados. Sem job persistido, a edição permanece utilizável e a avaliação não
é apresentada como confirmada.

As respostas são registradas no mecanismo first-party existente,
marketing.acquisition_events, como result_approved/result_rejected, com objeto
metadata.recovery_feedback (render_id, job_id, useful, reason, nodes_cost,
charged), feature editar e flow_version 2026-10-19. O objeto aninhado é exclusivo
da rota; o coletor público aceita somente propriedades escalares. A gravação
precisa confirmar persistência antes de a interface confirmar a resposta. GET
recupera a última resposta desse dono/render/job. Não há migração de schema.

Os eventos de navegação/preparo usam cta_clicked e os identificadores
onboarding_recovery_started, onboarding_recovery_viewed e
onboarding_recovery_prepared. Eles não comprovam utilidade. O gasto vem do job
do servidor, não do número mostrado pelo cliente. Para analisar recuperação,
considere a última resposta por render_id/job_id, separe versões, tráfego interno
e origem/coorte, e cruze com a avaliação negativa original; silêncio continua
com utilidade desconhecida. Não somar cada troca de resposta como pessoa nova.

Somente uma resposta útil salva permite os próximos passos. A oferta continua
restrita à conta gratuita individual elegível e à necessidade mensal declarada.
Preço vem do catálogo vigente; não há cobrança nem assinatura automática.

## Como usar 3.0 — 07/12/2026

O item **Como usar** da sidebar deixou de abrir o diálogo de duas etapas
(`WelcomeExperience`, apagado) e abre um passo a passo com caixinhas apontando
para a interface de verdade, na identidade do 3.0 (mesmos tokens do dashboard
e da sidebar: preto/porcelana, Geist 600, eyebrow numerado, filetes, pílula e o
azul só em detalhe).

**Onde mora.** Conteúdo e regras: `lib/onboarding/tour.ts` (sem React,
testado em `tests/onboarding-tour.test.ts`). Tela: `components/app/GuidedTour.tsx`
e `.module.css`. Casco (abrir, pausar para o Nodi, gravar a conclusão):
`components/app/WelcomeTour.tsx`.

**Passos.** Abertura (comparador do par demonstrativo e os três tempos
Envie/Ajuste/Gere) → Renderizar → Editar → Ampliar e Animar → Planta humanizada
e Blocos 3D → Histórico → saldo de nodes → Nodi → "Por onde você quer começar?"
(os mesmos três caminhos de `ONBOARDING_PATHS`, com a orientação e a lista do
caminho escolhido). Passo de módulo desligado em `lib/nav/modules-config.ts`
sai sozinho; sem `NODI_ENABLED`, sai o passo do Nodi e o "Perguntar ao Nodi".

**Caixinhas.** Um `<dialog>` modal transparente do tamanho da janela: o
destaque é um recorte cuja sombra escurece o resto da tela, com anel e pulso
azul; a caixa fica à direita, à esquerda, embaixo ou em cima do alvo (nessa
ordem, onde couber, `placeCard`) com uma seta no centro dele; passo sem alvo
fica no centro. Os alvos são `data-tour` no layout: `nav-<id do módulo>` nos
itens da sidebar, `saldo` no anel da conta e `nodi` no botão do assistente.
Nos passos da sidebar, ela fica aberta (`SIDEBAR_TOUR_EXPAND_EVENT`). Setas do
teclado avançam e voltam, Esc fecha, o foco vai para o botão principal (no
último passo, para a primeira escolha) e um aviso `aria-live` lê o passo. No
celular a caixa vai para cima ou para baixo do alvo, sem sair da tela.

**Em qualquer tela.** Como todos os alvos estão no layout do `/app`, o tour
abre onde a pessoa estiver, sem ir ao dashboard. A abertura automática da
primeira visita continua só no `/app`. `/app/...#tour` ainda abre o tour ao
chegar (links antigos e abrir em nova aba). Mudar de tela com o tour aberto
encerra o tour e conta como visto.

**Nodi.** Cada passo de ferramenta tem "Perguntar ao Nodi" com a dúvida da
base ligada a ele: o tour sai da tela, o painel abre já respondendo (resposta
determinística, sem custo de IA) e, quando a pessoa fecha o painel, o tour
volta no mesmo passo. O passo do Nodi aponta para o botão flutuante e tem
"Abrir o Nodi". No sentido contrário, o Nodi abre o tour pela ação
`start-tour` (resposta "Como usar a SpaceNode?") e pelo link "Como usar" no
rodapé do painel. Detalhes em `docs/NODI.md`.

**Medição.** Mesmos valores de `cta_clicked` da introdução anterior
(`onboarding_tour_started`, `onboarding_tour_skipped`,
`onboarding_source_selected`, `onboarding_first_action`) e o mesmo
`onboarding_completed` com outcome, agora com `surface=como_usar` e
`flow_version=2026-12-07` para separar as coortes. Novos:
`onboarding_tour_step_viewed` (step, step_index, steps_total),
`onboarding_tour_nodi_asked` (step, kb), `onboarding_tour_nodi_opened` e
`onboarding_tour_explore`. O dispensar também leva o passo em que a pessoa
saiu. Nenhum evento leva texto livre. Ver um passo não é evidência de
primeiro valor; a leitura continua a da tabela de Medição acima.

**Fica igual.** O Editar para render existente e a regra de
`profiles.onboarding_completed_at`. O vídeo de configuração saiu da
introdução e segue no guia do Renderizar clássico (`GenerateGuide`). Modelo e
foto mudaram de destino: ver a seção seguinte.

**Verificação.** TypeScript e ESLint sem erros nos arquivos alterados; 13
testes novos do tour, 3 dos eventos do Nodi e 3 casos novos na base do Nodi;
suíte inteira com as mesmas 5 falhas que já existiam antes desta mudança
(`free-signup-nodes`, `post-result-billing`). No navegador, com Sidebar,
Dashboard, WelcomeTour e NodiRoot reais e as rotas do Nodi simuladas: os
nove passos no escuro e no claro em 1440×900, celular de 390×844 sem a caixa
sair da tela, "Perguntar ao Nodi" respondendo e o tour voltando no mesmo
passo ao fechar o painel, Esc, fechamento pelo navegador sem deixar estado
preso, abertura pelo rodapé do Nodi e nenhum erro no console. Sem sessão real,
geração ou cobrança.

## Primeira imagem no Renderizar 3.0 — 07/12/2026

Com o Renderizar 3.0 como padrão, os caminhos **Um modelo 3D** e **Uma foto do
projeto** do "Como usar" abrem `/app/renderizar-3?onboarding=model|photo`. A
decisão é do servidor: o layout lê `RENDER3_ENABLED` e passa para o tour; sem a
chave, os dois voltam ao clássico com `#guia`. Links antigos com só
`?onboarding=model|photo` no `/app/generate` são levados ao 3.0 quando ele está
no ar. **Um render existente** continua indo ao Editar.

**Guia da primeira imagem.** `components/app/Render3Guide.tsx`, com conteúdo e
regras em `lib/onboarding/render3-guide.ts` (testado em
`tests/render3-guide.test.ts`). Mesma régua do guia clássico (`.spn-guide` sobre
vidro), em quatro passos que acompanham a tela, sem nunca gerar sozinho:

| Fase | Quando | O guia mostra |
| --- | --- | --- |
| Imagem | sem imagem | Orientação do caminho escolhido (modelo ou foto), a lista do que conferir, "Escolher imagem" e "Perguntar ao Nodi" (com `NODI_ENABLED`). Avisa que ler a imagem não gasta nodes. |
| Imagem (lendo) | leitura do print em andamento | Que o 3.0 está identificando ambiente e superfícies, sem custo. |
| Ajustes | leitura pronta | Luz e materiais são opcionais; atalhos que abrem os painéis de Luz e Materiais; o custo do clique com o motor atual. |
| Renderizar | geração em andamento | Que os nodes voltam se a geração falhar (estorno da rota). |
| Conferir | resultado na tela | Comparar com o original, Editar esta imagem, Ampliar e Concluir o guia. |

**Quando abre.** Pelo "Como usar" (`?onboarding=`) e por
`/app/renderizar-3#guia`, sempre. Sem esses, abre sozinho para a conta sem
render concluído (mesma contagem do clássico) até a pessoa fechar o guia uma
vez; a preferência fica no navegador, por conta
(`spn:render3-guide:dismissed:<userId>`). Depois de ler, o `?onboarding=` e o
`#guia` saem da URL para recarregar não reabrir. O link "guia" no topo do palco
reabre. No celular, a régua mostra só o nome do passo atual (os outros seguem
para o leitor de tela); a mudança vale também para o guia clássico.

**Medição.** `cta_clicked` com `surface=renderizar_3`,
`flow_version=2026-12-07` e `source` (model, photo ou vazio):
`onboarding_step_viewed` (step), `onboarding_upload_opened`,
`onboarding_config_opened` (panel), `onboarding_compare_toggled`,
`onboarding_nodi_asked`, `onboarding_guide_dismissed`,
`onboarding_guide_completed`, `onboarding_guide_reopened` e
`render_next_action` (editar, ampliar). O `onboarding_first_action` do tour
passou a levar `destination` (o caminho de destino), para separar quem foi ao
3.0 de quem foi ao clássico.

**Correção no funil.** Até aqui o Renderizar 3.0 não gravava
`generation_completed` nem `first_generation`: quem gerava só no 3.0 sumia dos
painéis que leem eventos (o `/admin/marketing/ads` ainda achava a pessoa pelo
`renders`, como "legado"). A rota `/api/render3` agora grava os dois depois da
resposta (`after`), com o mesmo critério de primeira imagem e as mesmas chaves
de idempotência do clássico (`render:<id>`, `first-render:<userId>`), mais
`version=3.0`; falha total não grava nada. A tela também passou a emitir
`renderizar_viewed` e `render_reference_selected` com `version=3.0`. Testado em
`tests/render3-funnel.test.ts`.

**Verificação.** TypeScript e ESLint sem erros nos arquivos alterados; testes
novos do guia, dos destinos e do funil; suíte inteira com as mesmas 5 falhas
anteriores (`free-signup-nodes`, `post-result-billing`). No navegador, com o
`Render3Client` real e as rotas de upload, leitura e geração simuladas: o tour
leva "Um modelo 3D" a `/app/renderizar-3?onboarding=model`; as cinco fases no
escuro, a foto no claro e o celular de 390×844; atalho de Materiais abrindo o
painel com foco; primeira visita abrindo sozinha e não reabrindo depois de
fechada; `#guia` reabrindo; "Perguntar ao Nodi" respondendo. Sem sessão real,
geração ou cobrança.
