# Nodi Revisões · piloto Pro e Studio

Acesse Histórico → Nodi Revisões, ou abra os detalhes de um render e escolha **Revisar com Nodi**. O primeiro fluxo trabalha com imagens estáticas salvas no histórico e uma superfície por vista. A revisão do Studio começa quando o arquiteto marca “Revisão da equipe”. Os participantes usam o mesmo pedido e confirmam o contorno de cada imagem.

## Preview

1. Use um projeto Supabase de teste com as migrations do aplicativo e a migration `20261201152000_nodi_revisoes.sql`. Ela acrescenta tabelas, um gatilho de auditoria e uma visão de custos.
2. Configure `EDIT_V4_ENABLED=1` e habilite o plano desejado com `NODI_REVISOES_PRO=1` ou `NODI_REVISOES_STUDIO=1`. As duas flags de revisão começam desligadas. O servidor consulta o plano do pagador do workspace. O Studio herda a revisão individual quando apenas o Pro estiver ligado.
3. Abra o preview com uma conta de teste Pro ou Studio, workspace ativo, pelo menos um render e as credenciais de teste habituais do Nodi e do Editar. Para o lote, prepare dois renders do mesmo ambiente. Com `EDIT_V4_CHARGE=0` a geração ainda chama provedores, mas o orçamento ao usuário é zero. Para testar débito real de nodes, ative a cobrança **no ambiente de teste**.
4. Use o pedido “Trocar as portas inferiores por freijó. Manter a bancada, o piso e os armários superiores”. Confira alvo e itens protegidos. Contorne as portas e confirme o valor. Procure desvios na imagem e compare com o parecer. A aprovação é sempre uma ação humana. O botão de exportação abre a ficha no diálogo de impressão do navegador para salvar como PDF.
5. No Studio, aprove a prova, adicione as vistas restantes, confira o total, atribua as vistas e execute o lote. Abra a revisão em outra conta da mesma equipe. Confira o comportamento com uma falha, um duplo clique e uma atualização da página. O lote é despachado em sequência pelo navegador. Fechar a página conserva as vistas concluídas e pendentes; ao voltar, confirme as pendentes para continuar.

## Cobrança e retomada

O servidor valida plano, escopo do workspace, origem da imagem, área, versão, preço e saldo. A troca de material usa o mesmo executor e o mesmo débito do Editar V4. A atualização condicional reserva uma versão e grava a tentativa na mesma transação. A chave da tentativa segue para o editor. Uma resposta perdida é reconciliada com o job persistido após a janela de execução. Se o editor não tiver registrado um estado final, a vista permanece em execução, evitando repetir uma cobrança incerta.

A visão administrativa `nodi_revision_costs` agrega por revisão e etapa as chamadas do planejamento, edição e conferência identificadas pelos medidores. Registra tokens, IDs de chamada e valores fornecidos pela telemetria. Valores confirmados dependem dos dados de faturamento efetivamente conciliados. `unsettled_calls` indica a cobertura pendente. Não use apenas os valores confirmados para concluir a margem enquanto houver chamadas sem preço final.

## Verificação

- `npm run typecheck`
- `npm test -- tests/nodi/revision-flow.test.ts tests/nodi/revision-route.test.ts`
- Os testes usam PostgreSQL local via PGlite e um editor simulado. A fidelidade das imagens e o custo final precisam de um ensaio com o provedor no preview.
