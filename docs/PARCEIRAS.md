# Indicações e Nodes de parceria

## Regra

O dono de uma conta compartilha `/r/<user_id>`. O vínculo com uma conta nova é
registrado uma única vez, no cadastro. A pessoa que indicou recebe Nodes extras
quando o indicado paga a primeira fatura da assinatura e a cada renovação paga:

| Plano do indicado na fatura | Nodes para quem indicou |
| --- | ---: |
| Essence | 200 |
| Pro | 400 |
| Studio | 800 |

Starter e Office são planos legados e não geram prêmios. Faturas de troca de
plano, faturas sem valor pago, cadastros gratuitos e pagamentos pendentes não
geram prêmios. Após o encerramento da assinatura, não há prêmio no ciclo
seguinte. O que já entrou fica no saldo extra, sem conversão em dinheiro.
Prêmios concedidos a partir de 7 de dezembro de 2026 valem 12 meses, como os
nodes extras comprados (proposta da regra de dezembro/2026, à espera do OK do
dono — `referralNodesExpiry` em `lib/billing/nodes.ts`); os de antes seguem
sem prazo de validade.

## Implementação

- `referrals` guarda um único indicador por conta indicada. O trigger captura
  o código no cadastro por e-mail, mesmo quando a confirmação chega em outro
  navegador. Os retornos de login com Google vinculam uma conta recém-criada.
- O webhook concede prêmios apenas em `invoice.paid` para criação e renovação,
  depois de verificar valor efetivamente pago. O ID da fatura é único no saldo
  de prêmios, protegendo contra reentregas do Stripe.
- `lumen_packs` continua sendo a bolsa de Nodes extras que o consumo já usa. A
  coluna `source_type` separa compras de indicações no extrato.
- `/app/parcerias` mostra link, indicados, potencial por ciclo e histórico
  (tela 3.0, abaixo).

## Tela (Parcerias 3.0, 07/12/2026)

`app/app/parcerias/page.tsx` só busca dados; a apresentação é
`_components/ParceriasView.tsx` (identidade do 3.0, os mesmos tokens do
Dashboard e da Equipe, escuro e claro, em `Parcerias.module.css`). As regras
ficam em `lib/referrals/view.ts`, com testes em `tests/referrals.test.ts`.

- **Abertura:** o link com "Copiar link", "Enviar no WhatsApp" (mensagem
  pronta com o link) e o compartilhar do sistema onde o navegador tem (celular).
  O link vem de `NEXT_PUBLIC_APP_URL` (sem ela, `https://spacenode.app`): o
  que a tela mostra é o que copia, também num preview.
- **Números:** assinando agora, nodes por ciclo e nodes recebidos (quanto
  ainda está no saldo e o primeiro vencimento). Sem indicações, a tela não
  mostra zeros: abre "Como funciona" primeiro.
- **01 Indicações:** e-mail mascarado, data do cadastro, situação (Assinando,
  Plano sem prêmio, Assinatura encerrada, Aguardando assinatura), nodes do
  próximo pagamento e o total já recebido.
- **02 Nodes recebidos:** um prêmio por linha, com a validade ("vale até",
  "sem prazo de validade") e quanto ainda está no saldo, usado ou vencido.
- **03 Como funciona:** três passos, a tabela por plano e as regras.

A tela diz o mesmo que o webhook faz:

- **Prêmio:** a tabela de `grant_referral_nodes`, inclusive o valor fixo de 200
  (`referrals.reward_override_nodes`) das parcerias antigas, que vale também
  para Starter e Office. Se a coluna não existir no banco, a tela lê sem ela.
- **Assinando** é ter assinatura de verdade: `stripe_subscription_id` gravado
  com plano pago, ou contrato anual do Asaas ativo (a regra de
  `lib/billing/paying.ts`). Plano pago de cortesia aparece como aguardando,
  porque não gera prêmio.
- **Validade:** sai de `referralNodesExpiry`. Se ela voltar a devolver `null`,
  o texto da tela passa sozinho para "não vencem".

## Divulgação no app (07/12/2026)

**Faixa no Dashboard** (`app/app/_components/ReferralBand.tsx`), entre os
números da conta e os recentes: "Indique quem projeta com você." (ou "Seu link
já trouxe N cadastros."), a tabela de prêmios numa frase e as ações Copiar
link, WhatsApp e Como funciona. Quem vê (`showReferralBand`):

- quem já tem uma imagem pronta entre as recentes (sabe o que está indicando);
- quem usa a própria conta. Membro do escritório de outra pessoa fica de fora:
  o prêmio cairia na conta pessoal, que ele não usa enquanto gera pelo saldo do
  escritório (ver "Em aberto");
- quem não clicou em "Agora não" nos últimos 90 dias. A escolha fica no cookie
  `spn_parcerias_dash`, lido no servidor para a faixa não piscar.

**Medição**, no `cta_clicked` que o funil já tem (sem migration), com
`source` = `dashboard` ou `pagina`: `parcerias_copiar` (cópia feita),
`parcerias_whatsapp`, `parcerias_compartilhar` (envio concluído no
compartilhar do sistema), `parcerias_ver` e `parcerias_dispensar`. No Meta o
evento vai como personalizado e só com consentimento de marketing, como os
demais cliques.

## Em aberto

- **E-mail sobre o programa.** A Política de Privacidade (cláusula de
  comunicações) diz que novidades e ofertas dependem de consentimento, e o
  único consentimento coletado é o de WhatsApp (`customer_contacts`,
  `marketing_opt_in`, texto "pelo WhatsApp"). Um e-mail de indicação para a
  base precisa antes de uma escolha própria para e-mail (Conta e cadastro, nova
  versão do aviso, descadastro no rodapé). Decisão do dono.
- **Membro de escritório que indica.** O prêmio vai para a conta pessoal dele,
  e o consumo debita a bolsa do dono do workspace. Decidir se o prêmio deveria
  ir para a bolsa do escritório.
- **Link curto** (`/r/vinicius` em vez do UUID) pede uma coluna de código
  único e a rota `/r/[code]` aceitando os dois formatos.

## Publicação

A migration foi aplicada e testada no projeto Supabase de desenvolvimento em
2026-10-02; o teste de crédito dos três planos e de idempotência foi desfeito
por rollback. Em 07/12/2026 o banco de produção já tinha `referrals` (com
`reward_override_nodes`), `lumen_packs.source_type` e `expires_at` e a
`grant_referral_nodes` de 4 parâmetros. A tabela de produção tem ainda colunas
de uma versão anterior (`status`, `revoked_at`, `fraud_flags`, `hold_until`…)
que o repositório não descreve e que nem a RPC nem a tela usam.
