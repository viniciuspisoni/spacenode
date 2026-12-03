# Trocar o Stripe pelo Asaas

Estudo de 01/12/2026, continuação de [ASAAS-ANUAL-PARCELADO.md](ASAAS-ANUAL-PARCELADO.md). Lá o Asaas entrava só para o anual em 12x. Aqui a pergunta é outra: e se ele cuidar de toda a cobrança?

**03/12/2026:** a Fase 1 está no código, desligada por flag. Ver [Fase 1 no código](#fase-1-no-código-03122026) e [Quem já assina pelo Stripe](#quem-já-assina-pelo-stripe).

No mesmo dia, as dúvidas que iam para o gerente de contas foram pesquisadas sem falar com ninguém. Fontes: a conta do Stripe, o sandbox do Asaas, a Central de Ajuda e os Termos do Asaas, e a Prefeitura de Porto Alegre. Ver [Respostas da pesquisa](#respostas-da-pesquisa-01122026).

## Resumo

**Vale a pena, mas não pela taxa.** Hoje são 4 assinaturas pagas, todas em preço antigo: três Starter a R$ 89 e um Essence a R$ 99, ou R$ 366 por mês. Em novembro, o Stripe ficou com R$ 18,72 delas (5,1%). No Asaas seriam R$ 12,90, ou R$ 9,24 na promoção: **economia de R$ 6 a R$ 9 por mês**. O que pesa de verdade são cinco coisas que o Stripe não entrega para esta conta:

1. **Pix já.** No Stripe a conta não tem a capacidade `pix_payments` (é só por convite). No Asaas basta cadastrar a chave Pix.
2. **Anual em até 12x.** O Stripe não parcela no Brasil. No Asaas, o Pro anual em 12x custa menos de taxa do que o anual à vista custa hoje no Stripe.
3. **Nota fiscal automática.** R$ 0,49 por NFS-e, emitida quando o pagamento confirma. Hoje é com o contador, à mão.
4. **Boleto** a R$ 1,99 (no Stripe, R$ 3,45), para escritório que só paga assim.
5. **Dinheiro do Pix no mesmo dia** e do boleto em D+1. No cartão, os dois pagam em cerca de 30 dias: o Stripe em D+30, o Asaas em D+32.

**O que se perde e precisa ser construído:**
- o portal do cliente (cancelar, trocar cartão, ver faturas);
- a insistência no cartão recusado: o Asaas tenta só até 2 dias depois do vencimento e depois tira o cartão da assinatura. A régua de cobrança passa a ser nossa;
- um checkout mais curto: o do Asaas pede CPF, celular e endereço;
- a assinatura criptográfica do webhook.

**O momento é bom.** Com 4 assinantes, migrar custa pouco. Cada assinante precisa digitar o cartão de novo no Asaas, e com 400 isso vira um projeto de retenção.

**Caminho:** em três fases.
- Primeiro as vendas avulsas: packs de nodes e anual, com Pix e 12x.
- Depois o mensal.
- Por último, desligar o Stripe.

Antes de escrever código, o dono precisa ter a conta de produção aprovada e juntar o que a nota fiscal pede: o certificado A1 e as escolhas do contador (ver Fase 0). O gerente de contas só entra para negociar a taxa do cartão, e não é urgente.

## O que melhora

| | Stripe hoje | Asaas |
|---|---|---|
| **Pix avulso** (packs, anual à vista) | Indisponível: a conta não tem `pix_payments`, que é liberado só por convite | Basta cadastrar uma chave Pix. R$ 1,99 por Pix (R$ 0,99 até 28/02/2027), dinheiro na hora |
| **Pix Automático** (assinatura no Pix) | Indisponível | Em produção desde 29/10/2026. **Liga sozinho**, sem gerente, quando a conta é elegível: PJ aprovada, CNPJ com 6 meses ou mais, chave Pix e Pix ativo. Sem custo além do Pix. Não tem retentativa: se faltar saldo, a cobrança fica em aberto |
| **Anual parcelado** | Não parcela no Brasil | Até 21x. 12x a 3,99% + R$ 0,49 sobre o total: Pro anual em 12x = **R$ 107,86** de taxa, contra **R$ 126,60** do anual à vista no Stripe |
| **Taxa do cartão** | 3,99% + R$ 0,39, **mais 0,7% do Stripe Billing** em toda fatura de assinatura (conferido na conta: R$ 0,62 por fatura de R$ 89) | 2,99% + R$ 0,49 à vista (1,99% até 28/02/2027), sem taxa de recorrência |
| **Nota fiscal** | O Stripe não emite NFS-e; hoje é com o contador | R$ 0,49 por nota. Pode sair sozinha na confirmação do pagamento, configurada uma vez por assinatura. Avisa por webhook (`INVOICE_AUTHORIZED` / `INVOICE_ERROR`). Emite pelo padrão nacional, o único que Porto Alegre aceita, com o certificado A1 da empresa (ver [Nota fiscal em Porto Alegre](#nota-fiscal-em-porto-alegre)) |
| **Boleto** | R$ 3,45 por boleto pago | R$ 1,99 (R$ 0,99 até 28/02/2027), crédito em D+1. Não entra no checkout hospedado: sai pela API ou pela página da fatura |
| **Quando o dinheiro cai** | Cartão em D+30, com repasse diário para o C6 (conferido na configuração da conta) | Cartão em D+32, Pix na hora, boleto em D+1. Antecipação do cartão: 1,25% ao mês à vista, 1,70% parcelado. No cartão, empata com o Stripe |
| **Conta** | Repasse para o C6 | Conta digital: 30 transferências grátis por mês, depois R$ 2 por Pix enviado; paga contas sem tarifa |
| **Comissão de parceiros** | Não usado | Split: parte de cada cobrança cai direto na conta do parceiro (fixo ou %). Serve para pagar afiliados e arquitetos parceiros em dinheiro; hoje a indicação paga em nodes. Subconta: R$ 12,90 para criar; taxa do split não publicada |
| **Lembretes de cobrança** | E-mails de falha do Stripe | E-mail, SMS (R$ 0,50), WhatsApp (R$ 0,55) e ligação (R$ 0,55). Importa no Pix e no boleto mensais, que dependem do cliente pagar |
| **Contestação** | R$ 55 por contestação | **Sem tarifa publicada**, e a tabela de taxas da API não tem esse item. A empresa perde o valor contestado, que fica retido durante a análise (Termos 14.13 a 14.15). Acima de 1% de contestações, o Asaas pode cobrar taxas extras ou suspender a conta (20.8) |
| **Antifraude** | Radar | Grátis em toda cobrança no cartão |

## O que piora ou precisa ser construído

| Ponto | Stripe | Asaas | O que fazer |
|---|---|---|---|
| **Portal do cliente** | Billing Portal pronto: cancela, troca cartão, mostra faturas | Não existe | Página própria em `/app/billing`. Ela lista as cobranças com o link da fatura e o PDF da nota. Cancelar = parar a renovação, mantendo o plano até o fim do período pago |
| **Trocar o cartão** | No portal | `PUT /v3/subscriptions/{id}/creditCard` funciona, mas recebe o número do cartão no nosso servidor | **Não usar:** passar número de cartão pelo nosso servidor põe a SpaceNode no escopo do PCI. Usar a página da fatura do Asaas, onde o cliente paga a cobrança em aberto com outro cartão, ou um checkout novo |
| **Mudar valor ou vencimento** de assinatura no cartão | Pelo portal ou pela API | Exige a tokenização liberada. A liberação é pedida ao atendimento e passa por análise | Sem tokenização, troca de plano vira assinatura nova pelo checkout. O dono decidiu não pedir a tokenização (03/12): é sempre assim |
| **Cartão recusado na renovação** | Smart Retries ligado; cancela no fim e o webhook rebaixa | Tenta capturar até **2 dias depois do vencimento**. Depois tira o cartão da assinatura, a cobrança fica vencida e **não tenta mais**: o cliente tem que abrir a fatura e digitar outro cartão. Os Termos (7.2.2) ainda deixam o Asaas cancelar assinatura que passa meses sem pagamento | Régua nossa: no `PAYMENT_OVERDUE`, e-mail e WhatsApp com o link da fatura no 1º, 3º e 7º dia. Sem pagamento até o fim do período, cancelar e abrir a cortesia de 90 dias. Pesa mais que no Stripe, onde as Smart Retries recuperam parte sozinhas |
| **Checkout** | Pede e-mail e cartão; tem Link e carteiras digitais | A página hospedada pede e-mail, nome, CPF/CNPJ, celular, endereço e cartão, com reCAPTCHA. **Recorrente só no cartão**; Pix só à vista | Mandar o cliente pré-criado com os dados que já temos, para encurtar a página. Medir a conversão antes e depois |
| **Desconto no 1º mês** | Cupom (`STRIPE_LAUNCH_COUPON_ID`) | O `discount` da assinatura é desconto por pagar antes do vencimento, não cupom. O checkout não tem desconto | 1ª cobrança avulsa com desconto e assinatura começando no mês seguinte. Hoje não há oferta ativa |
| **Troca de plano** | Calcula o proporcional | Não calcula | Hoje já é manual (o checkout devolve 409 e manda para o suporte). Sem perda |
| **Segurança do webhook** | Assinatura HMAC por evento | Só um token fixo no header `asaas-access-token` | Conferir o token, **reler a cobrança na API antes de creditar** e aceitar só os IPs do Asaas |
| **Reentrega do webhook** | Tenta por 3 dias | Pausa a fila depois de 15 falhas seguidas; guarda os eventos por 14 dias | Alerta quando a fila pausar. Endpoint para reprocessar |
| **Origem da venda** | `metadata` da session carrega `sn_aid`, campanha e consentimento | Só `externalReference`, que vem vazio nas parcelas | Tabela nossa de checkouts guarda a origem; o webhook busca por id |
| **Cartão estrangeiro** | Aceita (+2%) | Só com liberação prévia, pedida ao atendimento (análise de até 4 dias úteis). Depois, só cobrança avulsa e assinatura; sem parcelado, Pix, boleto ou link de pagamento | Pedir só quando aparecer cliente de fora. O público é brasileiro |
| **Ferramentas internas** | Leem o Stripe direto | — | Reescrever: auditoria de checkouts, snapshot comercial, progresso no WhatsApp e evento de compra do Meta |

## Custo por venda

Taxa de cada venda, sem antecipar. "Stripe" é 3,99% + R$ 0,39, mais 0,7% do Billing nas assinaturas. "Asaas" é a tabela padrão que vale depois de 28/02/2027.

| Venda | Valor | Stripe | Asaas cartão | Asaas cartão (promo) | Asaas Pix |
|---|---|---|---|---|---|
| Essence mensal | R$ 149 | R$ 7,38 (4,95%) | R$ 4,95 (3,32%) | R$ 3,46 | R$ 1,99 |
| Pro mensal | R$ 299 | R$ 14,41 (4,82%) | R$ 9,43 (3,15%) | R$ 6,44 | R$ 1,99 |
| Studio mensal | R$ 499 | R$ 23,79 (4,77%) | R$ 15,41 (3,09%) | R$ 10,42 | R$ 1,99 |
| Pro anual | R$ 2.691 | R$ 126,60 (4,70%) | R$ 80,95 (3,01%) | R$ 54,04 | R$ 1,99 |
| Studio anual | R$ 4.491 | R$ 211,02 (4,70%) | R$ 134,77 (3,00%) | R$ 89,86 | R$ 1,99 |
| Pack 500 | R$ 89 | R$ 3,94 (4,43%) | R$ 3,15 (3,54%) | R$ 2,26 | R$ 1,99 |
| Pack 4.000 | R$ 499 | R$ 20,30 (4,07%) | R$ 15,41 (3,09%) | R$ 10,42 | R$ 1,99 |

**Conferido na conta do Stripe em 01/12: a conta paga os 0,7% do Billing.** Ele aparece no extrato como "Billing - Usage Fee", um lançamento por dia com fatura paga. Exemplos: R$ 0,62 numa fatura de R$ 89 e R$ 0,69 numa de R$ 99. O cartão sai a 3,99% + R$ 0,39, ou R$ 3,94 numa fatura de R$ 89.

**Novembro de verdade:** 4 renovações somaram R$ 366. O Stripe ficou com R$ 18,72 (5,1%): R$ 16,16 de cartão e R$ 2,56 de Billing. No Asaas seriam R$ 12,90 na tabela padrão e R$ 9,24 na promoção.

**Em escala**, com tíquete médio de R$ 250:

| MRR | Stripe por mês | Asaas, só cartão | Asaas, 60% cartão e 40% Pix | Economia |
|---|---|---|---|---|
| R$ 500 | R$ 24 | R$ 16 | R$ 11 | R$ 8 a R$ 13 |
| R$ 10.000 | R$ 485 | R$ 319 | R$ 223 | R$ 166 a R$ 262 |
| R$ 50.000 | R$ 2.423 | R$ 1.593 | R$ 1.115 | R$ 830 a R$ 1.308 |

**Margem do Studio anual:** o líquido por node vai de R$ 0,0892 (Stripe) para R$ 0,0908 no cartão do Asaas e R$ 0,0935 no Pix. Em 12x, fica em R$ 0,0898. Todos longe do piso de R$ 0,0729.

## Resultados no sandbox (01/12/2026)

Rodados com `scripts/asaas-sandbox.mjs` (comandos novos `taxas`, `assinar` e `raw`). As assinaturas de teste foram apagadas depois.

**1. A tabela de taxas da conta vem pela API** (`GET /v3/myAccount/fees`). É a do sandbox; a de produção pode ter outras condições.
- Cartão: 2,99% à vista, 3,49% até 6x, 3,99% até 12x, 4,29% até 21x, mais R$ 0,49. Promoção de 1 ponto a menos até 28/02/2027. Crédito em 32 dias.
- Pix: R$ 1,99 (R$ 0,99 na promoção). O campo `monthlyCreditsWithoutFee: 100` é a isenção de 100 Pix recebidos por mês. Ela **não vale para as nossas cobranças**: segundo a página de Pix do Asaas, é só para pessoa física. Também é só para Pix na chave ou em QR code estático; o Pix de fatura, com QR code dinâmico, paga a taxa normal.
- Boleto: R$ 1,99 (R$ 0,99 na promoção), crédito em 1 dia.
- NFS-e: R$ 0,49. Negativação na Serasa: R$ 9,90. Notificação: SMS R$ 0,50, WhatsApp R$ 0,55, ligação R$ 0,55, carta R$ 2,91.
- Transferências: 30 grátis por mês; Pix enviado R$ 2; TED R$ 5.

**2. Assinatura mensal no cartão, criada pela API:**
- a 1ª cobrança nasceu `CONFIRMED` na hora;
- o líquido do Pro foi R$ 292,56 (R$ 6,44 de taxa = 1,99% + R$ 0,49);
- o token do cartão volta na resposta;
- a próxima cobrança ficou para 01/01/2027.

**3. O sandbox não simula recusa pela API.** Os dois cartões de recusa da documentação foram **aprovados**, tanto na assinatura quanto numa cobrança avulsa:
- Mastercard 5184 0197 4037 3151;
- Visa 4916 5613 5824 0741.

A regra de retentativa estava na Central de Ajuda (ver "O que piora"). Um teste em produção só confirmaria quais webhooks chegam.

**4. Pix Automático foi recusado**, com a mensagem: "Você não possui permissão para utilizar este recurso. Entre em contato com seu gerente de contas".

A documentação explica a recusa. É a resposta padrão quando a conta não é elegível e a assinatura manda `pixAutomaticAuthorizationMode`. A conta do sandbox não tem chave Pix, então não é elegível. Em produção não precisa de gerente: a oferta liga sozinha quando a conta é elegível. Sem o campo, a assinatura nasce sem a oferta e sem erro.

**5. Assinatura no Pix sem chave Pix cadastrada virou `BOLETO`.** Taxa de R$ 0,99. Em produção, a chave Pix do CNPJ tem que existir antes.

**6. O checkout hospedado tem limites:**
- recorrente (`RECURRENT`) só aceita cartão: "CREDIT_CARD é o único método de pagamento permitido para operações RECURRENT";
- Pix só à vista: "O tipo de cobrança DETACHED é obrigatório para o método de pagamento PIX";
- o checkout recorrente só no cartão foi criado sem erro.

Então a assinatura no Pix sai pela API (com Pix Automático), não pela página hospedada.

**7. Trocar o cartão da assinatura:** `PUT /v3/subscriptions/{id}/creditCard` funcionou e não gerou cobrança nova. Mas ele recebe o número do cartão, ver "O que piora".

**Ainda não testado:**
- o pagamento na página hospedada: o reCAPTCHA exige uma pessoa;
- o evento `CHECKOUT_PAID`;
- a emissão de NFS-e, que exige o certificado A1 na conta. O sandbox já mostra o que Porto Alegre pede, ver abaixo;
- a renovação no mês seguinte: o sandbox não adianta o relógio.

## Nota fiscal em Porto Alegre

- **Só padrão nacional.** Desde 01/11/2025, Porto Alegre emite NFS-e só pelo sistema nacional. O Nota Legal ficou para consultar e cancelar notas antigas.
- **Sem homologação com a prefeitura.** O Asaas emite pelo Portal Nacional e pede um destes acessos:
  - o certificado digital e-CNPJ A1 (.pfx), que é o recomendado;
  - o CNPJ e a senha do próprio Portal Nacional. O login gov.br não serve.
- **O que o sandbox mostra** (a conta de teste está em Porto Alegre, `GET /v3/fiscalInfo/municipalOptions`):
  - autenticação por certificado;
  - cancelamento suportado;
  - NBS obrigatório;
  - campo de regime do Simples no portal nacional.
- **Inscrição municipal:** a prefeitura não deixa emitir sem ela. Se o contador já emite NFS-e da SpaceNode, a inscrição existe e o CNPJ já está habilitado no Portal Nacional.
- **Reforma tributária:** desde 2026, as notas levam campos de IBS e CBS. O Asaas os preenche no cadastro do serviço.

**Códigos de serviço** que o sandbox lista para Porto Alegre:

| Código | Serviço | ISS em Porto Alegre* |
|---|---|---|
| 01.03.01 | Processamento de dados, aplicativos e sistemas de informação | 5% |
| 01.03.02 | Armazenamento ou hospedagem de dados, aplicativos e sistemas | 2% |
| 01.05.01 | Licenciamento ou cessão de direito de uso de software | 2% |

O NBS que descreve o produto é o 1.1506.21.00: "Serviços de hospedagem de aplicativos e programas software como serviço (SaaS)". O de licenciamento é o 1.1103.22.00.

\* As alíquotas vêm de um site terceiro que copia a parametrização do sistema nacional (05/11/2026) e valem para o regime geral. No Simples, o ISS vai dentro do DAS. **A escolha do código é do contador**: no regime geral, 01.03.01 paga 5% de ISS, e 01.03.02 ou 01.05.01 pagam 2%.

**Anual parcelado:** a nota pode sair uma pelo total ou uma por parcela.
- **Pelo total:** só se for agendada antes da 1ª parcela ser paga. No cartão, isso quer dizer antes da confirmação, e a confirmação acontece na hora.
- **Depois da confirmação:** ou uma nota por parcela, ou uma nota avulsa pelo total. A avulsa sai pela API, com o cliente como origem, no webhook de confirmação.

Qual das duas usar é decisão do contador.

## Plano em fases

### Fase 0: antes do código (dono)

- **Conta de produção** aprovada como PJ, no nível 3: dados, documentos e selfie.
- **Chave Pix** do CNPJ cadastrada. Com ela, e com o CNPJ aberto há 6 meses ou mais, o Pix Automático liga sozinho.
- **Transferência automática** do saldo para o C6, para o dinheiro não ficar parado no Asaas.
- **Nota fiscal:**
  - o certificado e-CNPJ A1 (o do contador ou um novo) ou a senha do CNPJ no Portal Nacional;
  - com o contador: código de serviço, NBS, regime tributário e a nota do anual parcelado (uma pelo total ou uma por parcela).
- **Só se precisar**, pedido ao atendimento:
  - a tokenização, para mudar valor ou vencimento de assinatura no cartão. **O dono decidiu não pedir (03/12):** a troca de plano é sempre uma assinatura nova pelo checkout;
  - o recebimento internacional, para cliente com cartão de fora.
- **Gerente de contas:** só para negociar a taxa do cartão, quando o volume justificar.

### Fase 1: vendas avulsas (3 a 4 dias de código)

- **O que entra:**
  - packs de nodes no Pix e no cartão;
  - anual à vista no Pix;
  - anual em até 12x no cartão.
- **Por que primeiro:**
  - não tem renovação, então não depende de retentativa nem de portal;
  - o Pix entra no ar.
- O mensal continua no Stripe.
- O anual em 12x segue o plano de [ASAAS-ANUAL-PARCELADO.md](ASAAS-ANUAL-PARCELADO.md).

### Fase 2: mensal no Asaas (5 a 7 dias)

- **Cobrança:**
  - checkout recorrente no cartão;
  - Pix Automático pela API, que liga sozinho com a conta elegível. **Fica para janeiro** (decisão do dono, 03/12): o CNPJ abriu em 15/07/2026 e só fica elegível a partir de 15/01/2027. Nada dele foi construído, nem atrás de flag.
- **Telas e avisos:**
  - página própria de assinatura;
  - régua do cartão recusado: o Asaas desiste 2 dias depois do vencimento.
- **Rotinas:**
  - NFS-e automática por assinatura;
  - cancelamento no fim do período, por cron.
- **Novas assinaturas** passam a sair só pelo Asaas.
- O Stripe fica só renovando quem já assina.
- **Estado em 03/12/2026:** o cartão, a página, a régua e o cron estão em código, desligados. Falta a NFS-e; o Pix Automático entra a partir de 15/01/2027. Ver [Fase 2 no código](#fase-2-no-código-03122026).

### Fase 3: sair do Stripe (1 a 2 dias)

- **Assinantes atuais:** convidar os 4 a assinar pelo Asaas na próxima renovação, com um bônus de nodes. Cancelar a do Stripe no fim do período pago.
- **Conta do Stripe:** manter aberta por uns 180 dias, para estornos e contestações.
- **Termos e Privacidade:** pôr o Asaas como operador (cláusulas 4 a 6) e revisar a cláusula de pagamento.

**Total:** cerca de 2 semanas de código, mais o tempo de aprovar a conta e configurar a nota fiscal.

## O que muda no código

Hoje 67 arquivos citam o Stripe. O núcleo:
- o checkout (`app/api/stripe/checkout/route.ts`, 416 linhas);
- o webhook (`app/api/stripe/webhook/route.ts`, 727 linhas);
- o portal;
- a recarga anual;
- o Pix.

**O que se aproveita sem mudança:**
- o crédito de nodes (`grant_plan_nodes`, que já recebe `source_input`);
- a idempotência pelo `node_ledger`;
- o período de cortesia (`start_nodes_grace`);
- o cálculo dos meses do anual (`dueAnnualMonths`).

| Peça | Onde | O que faz |
|---|---|---|
| Cliente do Asaas | `lib/asaas/client.ts` (novo) | Chamadas com `access_token`; sandbox ou produção por env; nunca recebe número de cartão |
| Qual gateway | `profiles.billing_provider` (`stripe` / `asaas`) | O billing, o checkout e as guardas de assinatura dupla leem daqui |
| Tabelas | migration nova | `asaas_customers`, `asaas_checkouts` (com a origem da venda para o funil), `asaas_subscriptions`, `asaas_webhook_events` (id do evento como chave) |
| Checkout | `app/api/asaas/checkout/route.ts` | Plano mensal (`RECURRENT`, cartão); anual e packs (`DETACHED` + `INSTALLMENT`, cartão e Pix) |
| Webhook | `app/api/asaas/webhook/route.ts` | Token, relê a cobrança na API, credita: plano pelo `grant_plan_nodes` com `source_input: 'asaas'`, pack pelo `add_lumen_pack` com chave `asaas:<cobrança>`. Estorno e chargeback encerram o contrato |
| Recarga e prazos | `app/api/cron/annual-nodes` + cron novo | Meses 2 a 12 do anual do Asaas; cancelamento no fim do período; cobrança vencida há N dias vira cancelamento e cortesia de 90 dias |
| Página de assinatura | `app/app/billing/BillingClient.tsx` | Para quem está no Asaas: plano, próxima cobrança, faturas com link e nota, botão de cancelar, link para pagar a fatura em aberto |
| Funil e Meta | `lib/analytics/*`, `lib/marketing/*` | Compra e renovação a partir do evento do Asaas, com a origem da tabela de checkouts |
| Internas | `checkout-audit`, `commercial/snapshot`, `whatsapp/progress` | Ler das tabelas nossas em vez de chamar o Stripe |
| Legais | `/termos`, `/privacidade` | Asaas como operador; regra do anual parcelado e do cancelamento |
| Envs | Vercel | `ASAAS_API_KEY`, `ASAAS_WEBHOOK_TOKEN`, `ASAAS_ENV`, `BILLING_PROVIDER_NEW_SALES` |

## Fase 1 no código (03/12/2026)

Packs de nodes e plano anual pelo checkout hospedado do Asaas. Uma página só, com Pix e cartão: o Pix sai à vista e o anual aceita o cartão em até 12x sem juros. O mensal continua no Stripe.

**Como funciona:**
- **Checkout** (`app/api/asaas/checkout`):
  - cria o checkout no Asaas e grava a linha em `asaas_checkouts` (usuário, produto, valor, origem da venda para o funil);
  - devolve o link, como a rota do Stripe;
  - na segunda compra, abre com o cliente que o Asaas criou na primeira (`profiles.asaas_customer_id`).
- **Webhook** (`app/api/asaas/webhook`):
  - confere o token, guarda o id do evento e relê a cobrança na API;
  - liga a cobrança ao usuário pelo `payment.checkoutSession`, que é o id do checkout;
  - pack: `add_lumen_pack` com a chave `asaas:<checkout>`;
  - anual: cria o contrato (`asaas_contracts`) e credita o 1º mês pelo `grant_plan_nodes` com a chave `asaas:annual:<checkout>:0`. As 12 parcelas do 12x caem na mesma chave e creditam uma vez só.
- **Cron** `annual-nodes`, de hora em hora: credita os meses 1 a 11 no aniversário. No fim do contrato, encerra e abre a janela de 90 dias do saldo.
- **Estorno ou chargeback do anual**, nesta ordem:
  1. saem do saldo só os nodes que o contrato creditou (a soma das chaves `asaas:annual:<checkout>:*`), até o que houver de saldo. A RPC é `revoke_granted_plan_nodes`, idempotente pela chave `asaas:revoke:<checkout>`. O que a pessoa tinha antes fica: o assinante do mensal que passou para o anual e pediu o arrependimento não perde o que pagou no Stripe;
  2. sem outra assinatura, o plano volta ao free e o saldo restante ganha os 90 dias de sempre;
  3. o contrato é encerrado por último, para a reentrega do Asaas refazer os passos 1 e 2 se um deles falhar.
- **Estorno ou chargeback de pack:** zera o que sobrou do pack.
- **Acordo com o cliente que mantenha alguma coisa:** ajuste à mão.

**Verificado:**
- 18 testes em `tests/asaas.test.ts` e 3 em `tests/asaas-billing-ui.test.ts`;
- typecheck;
- o sandbox aceitou o corpo exato que a rota monta, para o anual e para o pack;
- o sandbox recusa callback em `localhost`. Em dev, a volta cai em `https://spacenode.app`;
- **compras reais no sandbox pelo preview, em 03/12/2026.** Os avisos foram reentregues à mão na rota real, porque o preview fica atrás do login da Vercel e o Asaas não chega nele:
  - **pack de 500 no cartão, R$89:** a taxa foi de R$2,26, que é 1,99% + R$0,49 da promoção à vista. O pack entrou, a reentrega e o `PAYMENT_RECEIVED` não somaram, e o estorno zerou o pack;
  - **Essence anual em 12x:** as 12 parcelas chegam `CONFIRMED` na hora, todas com o `checkoutSession`. A 1ª abriu o contrato e deu +800 nodes, e a 2ª não somou. O cron com a data adiantada creditou o mês 1 uma vez. O estorno de `/installments/{id}/refund` pôs as 12 parcelas em `REFUNDED`;
  - **a regra nova do estorno**, rodada no banco com os dados dessa compra: tirou os 1.600 nodes do contrato, deixou os 62 de antes com 90 dias, e a segunda chamada não fez nada;
- **detalhe da API:** o `externalReference` do checkout não passa para a cobrança. Só o `checkoutSession` liga a cobrança ao usuário.

**Ainda não verificado:** o Asaas entregando o webhook direto no nosso endereço. Isso se confere na primeira venda em produção.

**Para ligar:**
1. Itens da Fase 0: conta de produção aprovada e chave Pix do CNPJ.
2. As migrations `20261203120000_asaas_checkout.sql` e `20261203150000_asaas_revoke_contract_nodes.sql` já estão aplicadas em produção (03/12/2026).
3. Na Vercel:
   - `ASAAS_ENV=production`;
   - `ASAAS_API_KEY` (a chave `$aact_prod_…`; o código recusa chave e ambiente trocados);
   - `ASAAS_WEBHOOK_TOKEN`;
   - `NEXT_PUBLIC_ASAAS_CHECKOUT_ENABLED=1`;
   - depois, um deploy com build novo, porque a flag `NEXT_PUBLIC` entra no build.
4. No painel do Asaas, cadastrar o webhook:
   - URL `https://spacenode.app/api/asaas/webhook`;
   - o mesmo token;
   - envio sequencial;
   - eventos `PAYMENT_CONFIRMED`, `PAYMENT_RECEIVED`, `PAYMENT_REFUNDED`, `PAYMENT_PARTIALLY_REFUNDED`, `PAYMENT_CHARGEBACK_REQUESTED`, `PAYMENT_CHARGEBACK_DISPUTE`, `CHECKOUT_CANCELED` e `CHECKOUT_EXPIRED`.
5. Termos e Privacidade:
   - pôr o Asaas como operador;
   - a regra do anual: 12 meses, 7 dias de arrependimento com estorno integral, depois sem reembolso proporcional.
6. Uma compra real de pack no Pix, com estorno em seguida, para ver o webhook em produção.

**Fica para depois:**
- o aviso de renovação do anual, 30 dias antes, com um checkout novo;
- a NFS-e automática;
- o anual na landing (`PricingToggle` e LP do 3.0, que ainda seguem `NEXT_PUBLIC_ANNUAL_BILLING_ENABLED`);
- o mensal: ver [Fase 2 no código](#fase-2-no-código-03122026).

## Fase 2 no código (03/12/2026)

O plano **mensal** de quem assina agora, no cartão, pelo checkout recorrente do Asaas. Quem já assina pelo Stripe continua lá. Depende da Fase 1 (PR #383) e fica desligado atrás de uma flag nova, `NEXT_PUBLIC_ASAAS_MONTHLY_ENABLED`, que só vale com a da Fase 1 ligada.

**Só cartão, por decisão do dono (03/12).** O CNPJ abriu em 15/07/2026, e o Pix Automático pede 6 meses (ver [Respostas da pesquisa](#respostas-da-pesquisa-01122026)): só fica possível a partir de 15/01/2027 e não foi construído. A tokenização não será pedida ao Asaas, então a troca de cartão e a de plano são um checkout novo, com a assinatura antiga valendo até o fim do período.

**Checkout** (`app/api/asaas/checkout`, com a flag):
- `chargeTypes: ['RECURRENT']`, só cartão, ciclo `MONTHLY`, valor de `lib/plans.ts`;
- a 1ª cobrança vence hoje, e o cartão é cobrado na hora. Quem vem do Stripe com a renovação desligada tem a 1ª cobrança no fim do mês já pago;
- recusa (409) quem já tem o mensal do Asaas, um anual ativo ou o Stripe ainda renovando;
- a tela de planos manda o mensal para esta rota quando a flag está ligada.

**Webhook** (`lib/asaas/monthly.ts`):
- a assinatura nasce em `asaas_subscriptions` pelo `SUBSCRIPTION_CREATED` ou pela 1ª cobrança, o que chegar antes. Ela é ligada ao usuário pelo `checkoutSession` da assinatura;
- **cobrança paga:** `grant_plan_nodes` com a chave `asaas:sub:<assinatura>:<dia do ciclo>`. O `CONFIRMED` do cartão e o `RECEIVED` de 32 dias depois caem na mesma chave. A 1ª cobrança dá o plano; as outras renovam. O prêmio do indicador sai pela mesma chave;
- **cobrança recusada ou vencida** (`PAYMENT_CREDIT_CARD_CAPTURE_REFUSED`, `PAYMENT_REPROVED_BY_RISK_ANALYSIS`, `PAYMENT_OVERDUE`): abre a régua;
- **estorno ou chargeback:** tira os nodes daquele ciclo (`revoke_granted_plan_nodes`). Se é o mês atual, apaga a assinatura no Asaas e encerra. Estorno parcial fica só no log;
- **assinatura apagada no painel do Asaas** (`SUBSCRIPTION_DELETED` ou `SUBSCRIPTION_INACTIVATED`): vale como cancelamento, com o plano até o fim do período;
- duas assinaturas vivas na mesma conta (dois checkouts pagos em paralelo): a segunda é apagada no Asaas e o log pede o estorno à mão.

**Régua de cobrança.** É nossa, porque o Asaas desiste do cartão 2 dias depois do vencimento:
- o plano segue por 7 dias depois do vencimento, e o app mostra um aviso no topo com o link para resolver;
- dia 0: rascunho de e-mail "não conseguimos renovar";
- 2 dias antes do fim do prazo: rascunho de lembrete;
- no fim do prazo, o cron confere na API se a cobrança foi paga. Se não foi: apaga a assinatura no Asaas, grava o rascunho de "assinatura encerrada" e encerra. O plano volta ao free e o saldo do plano ganha o prazo da regra de nodes, contado do fim do período pago.

**Nenhum e-mail sai sozinho.** Os rascunhos ficam em `asaas_billing_notices`. O dono decide em `/admin/cobranca`:
- editar e enviar pelo Resend;
- marcar como enviado por outro canal;
- descartar.

**Página da assinatura** (`/app/billing/assinatura`), no lugar do portal do Stripe para quem assina pelo Asaas:
- status, valor, data da renovação e o cartão (bandeira e 4 últimos dígitos);
- as cobranças, com o recibo da paga e o link da que está em aberto;
- **cancelar:** apaga a assinatura no Asaas na hora, porque a cobrança do mês seguinte já existe (o Asaas gera cada uma 40 dias antes). O plano vale até o fim do período e quem encerra é o cron. Uma assinatura que ainda não foi cobrada acaba na hora;
- **trocar o cartão, trocar o plano ou reativar:** um checkout novo que substitui a assinatura. A 1ª cobrança da nova cai no fim do período já pago, ou hoje se há cobrança em atraso. A nova herda o início e o período, e a antiga é apagada no Asaas quando a nova nasce. O plano novo vale a partir da 1ª cobrança da nova. Para quem assina, a antiga acaba no fim do período: o plano dela vale até lá, sem cobrança dupla. Ela é apagada no Asaas antes porque a cobrança do mês seguinte já existe.

**Cron.** O `annual-nodes`, de hora em hora, sem mudar o `vercel.json`, agora também:
- encerra as canceladas no fim do período;
- roda a régua;
- confere na API a renovação que não deu sinal 1 dia depois do vencimento.

**Stripe:**
- o webhook do Stripe trata o mensal do Asaas já pago como trata o anual: não mexe no plano;
- o checkout do Stripe recusa quem tem o mensal do Asaas.

**Regra do saldo no fim.** Fica em `lib/asaas/nodes-rule.ts`. Hoje vale a de setembro: 90 dias depois do fim, e o prêmio do indicador sem validade. Depois da PR #386, as duas funções passam a delegar para a regra de dezembro. A troca está descrita no próprio arquivo.

**Migration** `20261204120000_asaas_monthly.sql`, **não aplicada:**
- `asaas_checkouts` aceita o ciclo mensal e ganha duas colunas: a assinatura que o checkout substitui e o vencimento da 1ª cobrança;
- `asaas_subscriptions`, com um índice único de uma assinatura viva por conta;
- `asaas_billing_notices`, os rascunhos da régua.

Todo o código tolera as tabelas ainda não existirem: a Fase 1 segue igual antes da migration.

**Verificado:**
- 41 testes em `tests/asaas-monthly.test.ts` (webhook, régua, cancelamento, troca, estorno e cron) e 10 em `tests/asaas-monthly-ui.test.ts`;
- os da Fase 1 seguem passando;
- typecheck.

**Ainda não verificado:**
- nada no sandbox. O roteiro está abaixo;
- a renovação real: o sandbox não adianta o relógio. O cron com a data adiantada cobre o nosso lado;
- a recusa do cartão: o sandbox aprova até os cartões de recusa. O roteiro abre a régua com um aviso montado.

### Fase 2: teste no sandbox

Feito com o dono. O Asaas não chega no preview (login da Vercel), então os avisos são reentregues localmente na rota real por `tests/asaas-monthly-replay.test.ts`. Esse teste:
- pula sozinho sem `ASAAS_REPLAY=1`;
- recusa produção;
- não imprime chave;
- **grava no banco do `.env.local`**.

1. Aplicar a migration no banco do `.env.local` (com o OK do dono).
2. Rodar o app local no sandbox, com `ASAAS_ENV=sandbox`, `NEXT_PUBLIC_ASAAS_CHECKOUT_ENABLED=1` e `NEXT_PUBLIC_ASAAS_MONTHLY_ENABLED=1`. Assinar um mensal numa conta de teste, com o cartão de teste. A volta do checkout cai em `https://spacenode.app`, porque o sandbox recusa `localhost`: voltar à mão.
3. Pegar os ids `sub_…` e `pay_…` no painel do sandbox, ou com `node scripts/asaas-sandbox.mjs raw GET /subscriptions?limit=1`.
4. Reentregar os avisos:

   ```powershell
   $env:ASAAS_REPLAY='1'; $env:ASAAS_REPLAY_ENV_DIR='C:/Users/Pisoni/spacenode'; $env:ASAAS_REPLAY_EVENTS='SUBSCRIPTION_CREATED:sub_xxx,PAYMENT_CONFIRMED:pay_xxx'; npx vitest run tests/asaas-monthly-replay.test.ts
   ```

5. **Conferir:**
   - o plano e os nodes do mês;
   - a linha `active` com o cartão;
   - reentregar de novo não soma nada.
6. **Régua:**
   - reentregar `PAYMENT_OVERDUE` com o id da cobrança do mês seguinte, que já existe e está `PENDING`: abre a régua e aparece o rascunho em `/admin/cobranca`;
   - rodar o cron depois do prazo, com `$env:ASAAS_REPLAY_CRON_AT` 8 dias à frente: a assinatura é apagada no sandbox e encerrada.
7. **Cancelar e trocar**, numa assinatura nova:
   - cancelar na página da assinatura;
   - o cron com a data depois do fim do período encerra;
   - "Trocar o cartão" abre um checkout novo. Reentregar o `SUBSCRIPTION_CREATED` da nova marca a antiga como trocada.
8. Apagar as assinaturas de teste no sandbox.

### Fase 2: o que falta do dono

Já respondido em 03/12: o CNPJ abriu em 15/07/2026, o mensal sai só no cartão e a tokenização não será pedida.

1. **Aplicar a migration** `20261204120000_asaas_monthly.sql`, com OK, sem `supabase db push`.
2. **Fazer o teste no sandbox** do roteiro acima.
3. **No painel do Asaas, somar ao webhook** os eventos:
   - `SUBSCRIPTION_CREATED`, `SUBSCRIPTION_DELETED` e `SUBSCRIPTION_INACTIVATED`;
   - `PAYMENT_OVERDUE`, `PAYMENT_CREDIT_CARD_CAPTURE_REFUSED` e `PAYMENT_REPROVED_BY_RISK_ANALYSIS`.
4. **Na Vercel**, depois do teste:
   - `NEXT_PUBLIC_ASAAS_MONTHLY_ENABLED=1`, com um deploy novo;
   - `RESEND_API_KEY` e `RESEND_FROM`, se ainda não estiverem lá. Sem elas, os rascunhos só podem ser marcados como enviados por outro canal.
5. **Depois da PR #386**, trocar as duas funções de `lib/asaas/nodes-rule.ts` e os dois testes de "regra de saldo no fim".
6. **Revisar:**
   - os Termos: cobrança recorrente no cartão pelo Asaas, 7 dias de prazo para uma cobrança recusada, cancelamento valendo até o fim do período;
   - os textos dos rascunhos da régua, em `lib/asaas/subscriptions.ts`.
7. **Decisões tomadas aqui, que podem ser revistas:**
   - o prazo de 7 dias e o lembrete 2 dias antes;
   - o cancelamento apaga a assinatura no Asaas na hora;
   - os links de fatura e de recibo abrem a página do Asaas numa aba nova, como o portal do Stripe.

**Fica para depois:**
- o Pix Automático, possível a partir de 15/01/2027;
- a NFS-e automática por assinatura;
- o convite aos 4 assinantes do Stripe com o preço antigo (Fase 3). A rota só vende os planos da vitrine, pelo preço de `lib/plans.ts`.

## Quem já assina pelo Stripe

São 4 assinantes, todos no preço antigo: três Starter a R$ 89 e um Essence a R$ 99.

**O cartão não vem junto.** O Stripe só exporta dados de cartão para outro processador certificado PCI, a pedido e com análise. O Asaas não publica um processo para receber essa exportação. Para 4 clientes não compensa: quem trocar digita o cartão de novo ou paga no Pix.

**Recomendação: não forçar a troca.**
- **Na Fase 1 nada muda para eles.** O mensal segue renovando no Stripe, que custa uns R$ 18 por mês nesses 4. Nenhum precisa fazer nada.
- **Quem quiser o anual** (no Pix ou em 12x) já passa sozinho, pela tela de planos:
  1. desliga a renovação em "Gerenciar assinatura". O mês já pago continua valendo até o fim;
  2. compra o anual. O checkout do Asaas só abre com a renovação desligada, para não cobrar os dois;
  3. no fim do mês, o webhook do Stripe vê o anual ativo e não mexe no plano nem no saldo.
- **Na Fase 2**, com o mensal no Asaas, convidar cada um uns 5 dias antes da renovação. O convite traz um bônus de nodes, e o preço antigo fica mantido, porque o valor de uma assinatura no Asaas é livre. A 1ª cobrança no Asaas cai no dia em que o Stripe renovaria, e o Stripe fica marcado para cancelar no fim do período: sem cobrança dupla e sem dia sem plano. As mensagens passam pelo dono antes de sair.
- **Quem não responder** segue no Stripe até cancelar.
- **A conta do Stripe** fica aberta enquanto houver assinatura viva, e uns 180 dias depois da última, para estornos e contestações.

## Respostas da pesquisa (01/12/2026)

As perguntas que iam para o gerente, respondidas sem falar com ele:

| Pergunta | Resposta | Onde |
|---|---|---|
| A conta paga os 0,7% do Stripe Billing? | **Sim.** "Billing - Usage Fee" no extrato, 0,7% de cada fatura | Conta do Stripe, extrato de taxas |
| Em quanto tempo o Stripe repassa? | **D+30**, repasse diário para o C6 | Conta do Stripe, configuração de repasse |
| Precisa do gerente para o Pix Automático? | **Não.** Liga sozinho para conta PJ aprovada, com CNPJ de 6 meses ou mais, chave Pix e Pix ativo. A recusa do sandbox é a resposta padrão de conta não elegível | Docs do Asaas: oferta em assinaturas e FAQ do Pix Automático |
| E a tokenização? | Pedida ao atendimento, com análise. **Só é necessária** para mudar valor ou vencimento de assinatura no cartão | Docs do Asaas: tokenização e assinatura com cartão |
| O que acontece quando o cartão é recusado na renovação? | Tenta até 2 dias depois do vencimento. Depois tira o cartão, a cobrança fica vencida e não tenta mais | Central de Ajuda do Asaas |
| Tarifa de chargeback? | **Nenhuma publicada.** Perde-se o valor; acima de 1%, taxas extras ou suspensão | Termos do Asaas (14.13 a 14.15 e 20.8) e tabela de taxas da API |
| As 100 entradas de Pix grátis valem para cobranças? | **Não.** São só para pessoa física, na chave ou em QR code estático | Página de Pix e blog do Asaas |
| Aceitam cartão de fora do Brasil? | **Sim, com liberação prévia** (até 4 dias úteis), só em avulsa e assinatura | Central de Ajuda do Asaas |
| Limite para conta nova? | **Nenhum publicado para o cartão.** Os Termos deixam o Asaas criar limites diários de saque e prazos de liberação (4.5) e recusar transação por risco (7.6) | Termos do Asaas |
| A nota do parcelamento sai uma pelo total ou uma por parcela? | **As duas são possíveis.** Pelo total só se agendada antes da confirmação; depois, por parcela ou avulsa pelo total | Central de Ajuda do Asaas |
| Precisa homologar o Asaas com a prefeitura? | **Não.** Porto Alegre só usa o padrão nacional; basta o A1 ou a senha do Portal Nacional | Prefeitura de Porto Alegre e Central de Ajuda do Asaas |

**Ainda em aberto:**
- a taxa negociada do cartão, que só o gerente dá;
- o código de serviço, o regime e a nota do parcelado (contador).

## Fontes

- Sandbox do Asaas, `GET /v3/myAccount/fees` e testes de 01/12/2026 (`scripts/asaas-sandbox.mjs`)
- Sandbox do Asaas, `GET /v3/fiscalInfo/municipalOptions`, `/fiscalInfo/services` e `/fiscalInfo/nbsCodes` (conta em Porto Alegre)
- Conta do Stripe pela API (01/12/2026): configuração de repasse, extrato de taxas e faturas pagas
- [Asaas: falha no pagamento da assinatura com cartão](https://central.ajuda.asaas.com/hc/pt-br/articles/54672193044251)
- [Asaas: Termos e Condições de Uso](https://central.ajuda.asaas.com/hc/pt-br/articles/32096847160859)
- [Asaas: como receber pagamentos internacionais](https://central.ajuda.asaas.com/hc/pt-br/articles/31972902909851)
- [Asaas: nota fiscal para cobranças parceladas](https://central.ajuda.asaas.com/hc/pt-br/articles/32088310082459)
- [Asaas: ativar a NFS-e pelo Portal Nacional](https://central.ajuda.asaas.com/hc/pt-br/articles/54535178465819)
- [Asaas: dados de acesso ao Portal Nacional](https://central.ajuda.asaas.com/hc/pt-br/articles/54570528095643)
- [Asaas API: FAQ do Pix Automático](https://docs.asaas.com/docs/faq-2)
- [Asaas: lançamento do Pix Automático](https://blog.asaas.com/release/pix-automatico/)
- [Asaas API: tokenização](https://docs.asaas.com/reference/tokenizacao-de-cartao-de-credito)
- [Asaas API: assinatura com cartão](https://docs.asaas.com/docs/criando-assinatura-com-cartao-de-credito)
- [Asaas: Pix grátis nas 100 primeiras transações](https://blog.asaas.com/release/pix-gratuito-nas-100-primeiras-transacoes/)
- [Asaas: Pix](https://asaas.com/pix-asaas)
- [Porto Alegre: NFS-e Nacional obrigatória desde 1º de novembro](https://prefeitura.poa.br/smf/noticias/nfs-e-nacional-passa-ser-obrigatoria-em-porto-alegre-em-1o-de-novembro)
- [Porto Alegre: ISSQN](https://prefeitura.poa.br/carta-de-servicos/issqn-imposto-sobre-servicos-de-qualquer-natureza)
- [Porto Alegre: credenciamento para NFS-e](https://prefeitura.poa.br/smf/nota-legal/credenciamento-o-que-e)
- [Buscador NCM: ISS de Porto Alegre (site terceiro)](https://buscadorncm.com.br/iss/rs/porto-alegre)
- [Stripe: preços no Brasil](https://stripe.com/br/pricing)
- [Stripe Billing: preços](https://stripe.com/br/billing/pricing)
- [Stripe: disponibilidade de repasses](https://stripe.com/br/money-management/availability)
- [Asaas: preços e taxas](https://www.asaas.com/precos-e-taxas)
- [Asaas: cobrança no cartão](https://www.asaas.com/cobranca-cartao)
- [Asaas: nota fiscal](https://www.asaas.com/nota-fiscal)
- [Asaas API: assinaturas](https://docs.asaas.com/docs/assinaturas-recorr%C3%AAncia)
- [Asaas API: criar assinatura](https://docs.asaas.com/reference/create-new-subscription)
- [Asaas API: FAQ de assinaturas](https://docs.asaas.com/docs/faq-assinaturas)
- [Asaas API: eventos de assinatura](https://docs.asaas.com/docs/subscription-events)
- [Asaas API: eventos de cobrança](https://docs.asaas.com/docs/payment-events)
- [Asaas API: Pix Automático em assinaturas](https://docs.asaas.com/docs/oferta-autom%C3%A1tica-de-pix-autom%C3%A1tico-em-assinaturas-via-api)
- [Asaas API: Pix Automático](https://docs.asaas.com/docs/pix-automatico)
- [Asaas API: criar checkout](https://docs.asaas.com/reference/create-new-checkout)
- [Asaas API: notas fiscais](https://docs.asaas.com/docs/invoices)
- [Asaas API: NFS-e automática em assinaturas](https://docs.asaas.com/docs/emitir-notas-fiscais-automaticamente-para-assinaturas)
- [Asaas API: split](https://docs.asaas.com/docs/split-de-pagamentos)
- [Asaas API: testes com cartão](https://docs.asaas.com/docs/testando-pagamento-com-cart%C3%A3o-de-cr%C3%A9dito)
- [Quasa: Asaas ou iugu (tabela de 16/10/2026)](https://quasa.io/pt/media/asaas-ou-iugu-tarifa-publicada-vence-ate-o-volume-pedir-proposta)
