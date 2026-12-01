# Trocar o Stripe pelo Asaas

Estudo de 01/12/2026, continuação de [ASAAS-ANUAL-PARCELADO.md](ASAAS-ANUAL-PARCELADO.md). Lá o Asaas entrava só para o anual em 12x. Aqui a pergunta é outra: e se ele cuidar de toda a cobrança? Nada foi implementado nem contratado.

## Resumo

**Vale a pena, mas não pela taxa.** Com as 4 assinaturas pagas de hoje (MRR de ~R$ 416), a economia seria de uns R$ 10 por mês. O que pesa de verdade são cinco coisas que o Stripe não entrega para esta conta:

1. **Pix já.** No Stripe a conta não tem a capacidade `pix_payments` (é só por convite). No Asaas basta cadastrar a chave Pix.
2. **Anual em até 12x.** O Stripe não parcela no Brasil. No Asaas, o Pro anual em 12x custa menos de taxa do que o anual à vista custa hoje no Stripe.
3. **Nota fiscal automática.** R$ 0,49 por NFS-e, emitida quando o pagamento confirma. Hoje é com o contador, à mão.
4. **Boleto** a R$ 1,99 (no Stripe, R$ 3,45), para escritório que só paga assim.
5. **Dinheiro do Pix no mesmo dia** e do boleto em D+1.

**O que se perde e precisa ser construído:**
- o portal do cliente (cancelar, trocar cartão, ver faturas);
- a retentativa automática do cartão recusado, que o Asaas não documenta;
- um checkout mais curto: o do Asaas pede CPF, celular e endereço;
- a assinatura criptográfica do webhook.

**O momento é bom.** Com 4 assinantes, migrar custa pouco. Cada assinante precisa digitar o cartão de novo no Asaas, e com 400 isso vira um projeto de retenção.

**Caminho:** em três fases.
- Primeiro as vendas avulsas: packs de nodes e anual, com Pix e 12x.
- Depois o mensal.
- Por último, desligar o Stripe.

Antes de escrever código, o dono precisa resolver quatro coisas com o Asaas e a prefeitura (ver Fase 0).

## O que melhora

| | Stripe hoje | Asaas |
|---|---|---|
| **Pix avulso** (packs, anual à vista) | Indisponível: a conta não tem `pix_payments`, que é liberado só por convite | Basta cadastrar uma chave Pix. R$ 1,99 por Pix (R$ 0,99 até 28/02/2027), dinheiro na hora |
| **Pix Automático** (assinatura no Pix) | Indisponível | Em produção desde 29/10/2026, mas precisa de liberação do gerente de contas (o sandbox recusou, ver resultados) |
| **Anual parcelado** | Não parcela no Brasil | Até 21x. 12x a 3,99% + R$ 0,49 sobre o total: Pro anual em 12x = **R$ 107,86** de taxa, contra **R$ 126,60** do anual à vista no Stripe |
| **Taxa do cartão** | 3,99% + R$ 0,39, **mais 0,7% do Stripe Billing** em toda cobrança de assinatura | 2,99% + R$ 0,49 à vista (1,99% até 28/02/2027), sem taxa de recorrência |
| **Nota fiscal** | O Stripe não emite NFS-e; hoje é com o contador | R$ 0,49 por nota. Pode sair sozinha na confirmação do pagamento, configurada uma vez por assinatura. Avisa por webhook (`INVOICE_AUTHORIZED` / `INVOICE_ERROR`) |
| **Boleto** | R$ 3,45 por boleto pago | R$ 1,99 (R$ 0,99 até 28/02/2027), crédito em D+1. Não entra no checkout hospedado: sai pela API ou pela página da fatura |
| **Quando o dinheiro cai** | Conferir no Dashboard (a página de prazos do Stripe não lista o Brasil) | Cartão em D+32, Pix na hora, boleto em D+1. Antecipação do cartão: 1,25% ao mês à vista, 1,70% parcelado |
| **Conta** | Repasse para o C6 | Conta digital: 30 transferências grátis por mês, depois R$ 2 por Pix enviado; paga contas sem tarifa |
| **Comissão de parceiros** | Não usado | Split: parte de cada cobrança cai direto na conta do parceiro (fixo ou %). Serve para pagar afiliados e arquitetos parceiros em dinheiro; hoje a indicação paga em nodes. Subconta: R$ 12,90 para criar; taxa do split não publicada |
| **Lembretes de cobrança** | E-mails de falha do Stripe | E-mail, SMS (R$ 0,50), WhatsApp (R$ 0,55) e ligação (R$ 0,55). Importa no Pix e no boleto mensais, que dependem do cliente pagar |
| **Contestação** | R$ 55 por contestação | Tarifa não publicada (perguntar) |
| **Antifraude** | Radar | Grátis em toda cobrança no cartão |

## O que piora ou precisa ser construído

| Ponto | Stripe | Asaas | O que fazer |
|---|---|---|---|
| **Portal do cliente** | Billing Portal pronto: cancela, troca cartão, mostra faturas | Não existe | Página própria em `/app/billing`. Ela lista as cobranças com o link da fatura e o PDF da nota. Cancelar = parar a renovação, mantendo o plano até o fim do período pago |
| **Trocar o cartão** | No portal | `PUT /v3/subscriptions/{id}/creditCard` funciona, mas recebe o número do cartão no nosso servidor | **Não usar:** passar número de cartão pelo nosso servidor põe a SpaceNode no escopo do PCI. Usar a página da fatura do Asaas, onde o cliente paga a cobrança em aberto com outro cartão, ou um checkout novo |
| **Cartão recusado na renovação** | Smart Retries ligado; cancela no fim e o webhook rebaixa | **Não documentado** quantas vezes tenta. O sandbox não simula recusa: os cartões de recusa da doc foram aprovados | Perguntar ao gerente. Tratar `PAYMENT_OVERDUE` e `PAYMENT_CREDIT_CARD_CAPTURE_REFUSED`: e-mail nosso com o link da fatura e cancelamento depois de N dias |
| **Checkout** | Pede e-mail e cartão; tem Link e carteiras digitais | A página hospedada pede e-mail, nome, CPF/CNPJ, celular, endereço e cartão, com reCAPTCHA. **Recorrente só no cartão**; Pix só à vista | Mandar o cliente pré-criado com os dados que já temos, para encurtar a página. Medir a conversão antes e depois |
| **Desconto no 1º mês** | Cupom (`STRIPE_LAUNCH_COUPON_ID`) | O `discount` da assinatura é desconto por pagar antes do vencimento, não cupom. O checkout não tem desconto | 1ª cobrança avulsa com desconto e assinatura começando no mês seguinte. Hoje não há oferta ativa |
| **Troca de plano** | Calcula o proporcional | Não calcula | Hoje já é manual (o checkout devolve 409 e manda para o suporte). Sem perda |
| **Segurança do webhook** | Assinatura HMAC por evento | Só um token fixo no header `asaas-access-token` | Conferir o token, **reler a cobrança na API antes de creditar** e aceitar só os IPs do Asaas |
| **Reentrega do webhook** | Tenta por 3 dias | Pausa a fila depois de 15 falhas seguidas; guarda os eventos por 14 dias | Alerta quando a fila pausar. Endpoint para reprocessar |
| **Origem da venda** | `metadata` da session carrega `sn_aid`, campanha e consentimento | Só `externalReference`, que vem vazio nas parcelas | Tabela nossa de checkouts guarda a origem; o webhook busca por id |
| **Cartão estrangeiro** | Aceita (+2%) | Não confirmado | Perguntar. O público é brasileiro, então pesa pouco |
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

**Falta conferir no Dashboard do Stripe se a conta paga os 0,7% do Billing.** A página de preços do Brasil diz que sim, para o modelo "pagamento por consumo". Sem eles, o Stripe fica entre 4,0% e 4,3% nas mensalidades. O Asaas continua ~1 ponto mais barato no cartão.

**Em escala**, com tíquete médio de R$ 250:

| MRR | Stripe por mês | Asaas, só cartão | Asaas, 60% cartão e 40% Pix | Economia |
|---|---|---|---|---|
| R$ 500 (hoje) | R$ 24 | R$ 16 | R$ 11 | R$ 8 a R$ 13 |
| R$ 10.000 | R$ 485 | R$ 319 | R$ 223 | R$ 166 a R$ 262 |
| R$ 50.000 | R$ 2.423 | R$ 1.593 | R$ 1.115 | R$ 830 a R$ 1.308 |

**Margem do Studio anual:** o líquido por node vai de R$ 0,0892 (Stripe) para R$ 0,0908 no cartão do Asaas e R$ 0,0935 no Pix. Em 12x, fica em R$ 0,0898. Todos longe do piso de R$ 0,0729.

## Resultados no sandbox (01/12/2026)

Rodados com `scripts/asaas-sandbox.mjs` (comandos novos `taxas`, `assinar` e `raw`). As assinaturas de teste foram apagadas depois.

**1. A tabela de taxas da conta vem pela API** (`GET /v3/myAccount/fees`). É a do sandbox; a de produção pode ter outras condições.
- Cartão: 2,99% à vista, 3,49% até 6x, 3,99% até 12x, 4,29% até 21x, mais R$ 0,49. Promoção de 1 ponto a menos até 28/02/2027. Crédito em 32 dias.
- Pix: R$ 1,99 (R$ 0,99 na promoção). O campo `monthlyCreditsWithoutFee: 100` sugere 100 entradas de Pix grátis por mês. Falta confirmar se vale para cobranças ou só para Pix recebido na chave.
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

A política de retentativa precisa vir do gerente ou de um teste em produção com valor baixo.

**4. Pix Automático foi recusado**, com a mensagem: "Você não possui permissão para utilizar este recurso. Entre em contato com seu gerente de contas".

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
- a emissão de NFS-e, que exige dados fiscais na conta;
- a renovação no mês seguinte: o sandbox não adianta o relógio.

## Plano em fases

### Fase 0: antes do código (dono)

- **Conta de produção** aprovada como PJ.
- **Chave Pix** do CNPJ cadastrada.
- **Transferência automática** do saldo para o C6, para o dinheiro não ficar parado no Asaas.
- **Pedir ao gerente de contas:**
  - liberar o Pix Automático;
  - liberar a tokenização;
  - taxa negociada para o cartão;
  - política de retentativa do cartão;
  - tarifa de chargeback;
  - se aceita cartão estrangeiro;
  - limite para conta nova.
- **NFS-e:**
  - inscrição municipal em Porto Alegre;
  - homologação do Asaas com a prefeitura;
  - código do serviço e regime tributário, com o contador.
- **No Dashboard do Stripe**, conferir:
  - se a conta paga os 0,7% do Billing;
  - o prazo de repasse.

  É o que fecha a conta da economia.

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
  - Pix Automático pela API quando for liberado.
- **Telas e avisos:**
  - página própria de assinatura;
  - lembretes de cobrança.
- **Rotinas:**
  - NFS-e automática por assinatura;
  - cancelamento no fim do período, por cron.
- **Novas assinaturas** passam a sair só pelo Asaas.
- O Stripe fica só renovando quem já assina.

### Fase 3: sair do Stripe (1 a 2 dias)

- **Assinantes atuais:** convidar os 4 a assinar pelo Asaas na próxima renovação, com um bônus de nodes. Cancelar a do Stripe no fim do período pago.
- **Conta do Stripe:** manter aberta por uns 180 dias, para estornos e contestações.
- **Termos e Privacidade:** pôr o Asaas como operador (cláusulas 4 a 6) e revisar a cláusula de pagamento.

**Total:** cerca de 2 semanas de código, mais o tempo da conta, da prefeitura e do gerente.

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

## Perguntas para o gerente do Asaas

- Qual taxa de cartão vocês fazem para uma assinatura de SaaS (à vista, 2–6x, 7–12x) depois da promoção?
- Pode liberar o Pix Automático e a tokenização na abertura da conta?
- Quando a cobrança da assinatura no cartão é recusada, vocês tentam de novo? Quantas vezes e em que intervalo? A assinatura continua ativa?
- Qual é a tarifa de chargeback?
- As 100 entradas de Pix grátis por mês valem para cobranças geradas pela API?
- Aceitam cartão emitido fora do Brasil?
- Existe limite de valor ou de volume no cartão para conta nova?
- A nota fiscal de um parcelamento sai uma pelo total ou uma por parcela?

## Fontes

- Sandbox do Asaas, `GET /v3/myAccount/fees` e testes de 01/12/2026 (`scripts/asaas-sandbox.mjs`)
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
