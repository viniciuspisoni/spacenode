# Asaas para o anual parcelado

Estudo de 30/11/2026, continuação de [ANUAL-PARCELADO.md](ANUAL-PARCELADO.md). Nada foi implementado nem contratado.

## Resumo

O Asaas consegue vender o anual em até 12x no cartão por um checkout hospedado, sem mensalidade. Ele avisa a SpaceNode por webhook quando o pagamento é aprovado. O Stripe continua com tudo o que já faz hoje: mensal, pacotes de nodes e anual à vista.

O que fica com a SpaceNode:
- **liberar os nodes mês a mês**, com o mesmo cron que já faz isso para o anual do Stripe;
- **renovar no ano seguinte**: o Asaas não renova um parcelamento sozinho;
- pedir o **CPF ou CNPJ** do cliente, que o Asaas exige.

## Condições comerciais (páginas públicas)

| Item | O que o Asaas publica |
|---|---|
| Mensalidade e adesão | Nenhuma ("Zero mensalidade") |
| Cartão | "a partir de 1,99% + R$ 0,49" nos 3 primeiros meses. Depois, a tabela padrão, que fica dentro da conta; terceiros citam 3,49% (2x–6x) e 3,99% + R$ 0,49 (7x–12x) |
| Base da taxa | "fixa sobre o valor total, independente da quantidade de parcelas" |
| Recebimento | D+32 por parcela: uma parcela a cada 32 dias. A última de um 12x cai perto de 12 × 32 = 384 dias |
| Antecipação | 1,25% ao mês manual, 1,15% ao mês automática, sem IOF. Exige cadastro aprovado e selfie ou primeira transferência |
| Antifraude | Grátis em toda cobrança no cartão |
| Estorno | Sem custo, dentro do prazo da operadora |
| Chargeback | Tarifa não publicada |
| Nota fiscal (NFS-e) | R$ 0,49 por nota, emitida pelo próprio Asaas. Precisa de inscrição municipal e de homologação com a prefeitura de Porto Alegre |
| Conta PJ | Análise em até 2 dias úteis; dá para emitir cobranças antes disso |
| Transferências | 30 Pix por mês grátis |

**No Pro anual (R$ 2.691) em 12x sem juros, recebendo parcela a parcela:** ~R$ 108 com a taxa padrão citada por terceiros, ou ~R$ 54 na taxa de entrada dos 3 primeiros meses. O anual à vista no Stripe custa ~R$ 108. Antecipando tudo, subiria para ~R$ 309.

## Como seria a cobrança

1. **Checkout.** A página de planos chama uma rota nossa, que cria um checkout no Asaas (`POST /v3/checkouts`) com:
   - `chargeTypes: ["INSTALLMENT"]` e `installment.maxInstallmentCount: 12`;
   - `externalReference` com o user id e o plano;
   - `callback.successUrl` de volta para o app.

   O cliente escolhe as parcelas e paga na página do Asaas.
2. **Confirmação.** O webhook `CHECKOUT_PAID` (ou o `PAYMENT_CONFIRMED` da 1ª parcela) chega numa rota nova. Ela:
   - confere o header `asaas-access-token`;
   - grava o contrato;
   - ativa o plano e credita os nodes do 1º mês.
3. **Nodes dos meses 2 a 12.** São liberados no aniversário mensal, pela mesma lógica do `dueAnnualMonths` em `lib/billing/annual.ts`. Não dependem do ritmo das parcelas, porque no cartão o Asaas confirma o parcelamento na captura e libera o dinheiro a cada 32 dias.
4. **Estorno e chargeback.** `PAYMENT_REFUNDED` e `PAYMENT_CHARGEBACK_REQUESTED` param a liberação dos meses seguintes. O plano volta ao free no fim do período pago, ou na hora no caso de chargeback.
5. **Renovação.** 30 dias antes do fim do contrato, o app avisa e manda um link de checkout novo. O cartão guardado (tokenização) fica para uma segunda fase:
   - exige liberação pelo suporte do Asaas;
   - a doc não deixa claro se uma cobrança parcelada iniciada pela SpaceNode com o cartão guardado é permitida.

## O que muda no código

| Peça | Onde | O que faz |
|---|---|---|
| Cliente do Asaas | `lib/asaas/client.ts` (novo) | Chamadas à API com o header `access_token`; base de sandbox e de produção por env |
| Rota de checkout | `app/api/asaas/checkout/route.ts` (novo) | Cria o cliente no Asaas (CPF/CNPJ) e o checkout parcelado; devolve o link |
| Webhook | `app/api/asaas/webhook/route.ts` (novo) | Confere o token, guarda o id do evento (entrega "pelo menos uma vez"), ativa e credita pela RPC `grant_plan_nodes` com `source_input: 'asaas'` e chave `asaas:<installment>:<mês>` |
| Contrato | migration nova: tabela `asaas_contracts` | user, plano, id do parcelamento, início, fim, status (ativo, estornado, chargeback, encerrado) |
| Recarga mensal | `lib/billing/annual.ts` + `app/api/cron/annual-nodes` | Ganha um segundo laço, para os contratos do Asaas; reaproveita o `dueAnnualMonths` |
| Página de planos e billing | `PricingToggle`, LP do 3.0, `BillingClient` | Opção "Anual em até 12x" ao lado do anual à vista; na tela de assinatura, o contrato do Asaas em vez do botão do portal do Stripe |
| Guardas | checkout do Stripe | Não deixar o mesmo cliente ter assinatura no Stripe e contrato no Asaas ao mesmo tempo |
| Termos | `/termos` | Anual parcelado: 12 meses, arrependimento de 7 dias com estorno integral, depois sem reembolso proporcional |
| Envs na Vercel | `ASAAS_API_KEY`, `ASAAS_WEBHOOK_TOKEN`, `ASAAS_ENV` | Sandbox no `.env.local`, produção na Vercel |

O crédito de nodes, a idempotência e o cron já existem. O trabalho novo fica no checkout, no webhook e na tabela de contratos. A estimativa é de **2 a 3 dias** de código e testes no sandbox, mais o tempo da conta PJ e da nota fiscal.

## Pegadinhas já vistas na doc

- **`items[].imageBase64` é obrigatório no checkout**: precisa mandar uma imagem do plano (o ícone da SpaceNode serve).
- **`cpfCnpj` é obrigatório no cliente**: resolvido no sandbox. Sem mandar o cliente, a página do Asaas pede o CPF/CNPJ sozinha (ver resultados abaixo).
- **`remoteIp`** tem que ser o IP do cliente, não o do servidor, quando a cobrança é criada pela API.
- **Webhook:** responder 200 rápido. Depois de 15 falhas seguidas a fila pausa; os eventos ficam guardados por 14 dias.
- **Limite da API:** 25.000 chamadas a cada 12 horas. Não fazer polling; usar webhook.
- **Estorno:** a doc mostra estorno do parcelamento inteiro ou de um valor parcial. Não diz se dá para estornar uma parcela só.
- **NFS-e automática** está documentada para assinatura. Para parcelamento é por nota agendada (`POST /v3/invoices`), e não está claro se é uma nota pelo total ou uma por parcela.

## Resultados no sandbox (30/11/2026)

Rodados com `scripts/asaas-sandbox.mjs` na conta de teste da Spacenode Tecnologia LTDA.

**1. As 12 parcelas nascem confirmadas na hora.**
- O Pro anual em 12x (R$ 2.691) gerou 12 cobranças de R$ 224,25, todas `CONFIRMED` no momento da compra.
- Os vencimentos são mensais (30/11, 30/12, 30/01...). O crédito estimado de cada parcela cai uns 32 dias depois: a 1ª em 01/01/2027, a 12ª em 20/12/2027.
- Consequência: não dá para usar a confirmação de cada parcela como sinal mensal para liberar nodes. A liberação mês a mês fica com o cron, como no plano.

**2. Taxa no sandbox, sem antecipar:**

| Forma | Taxa | Líquido do Pro anual |
|---|---|---|
| 12x | R$ 80,88 (3,01%): R$ 6,74 por parcela | R$ 2.610,12 |
| À vista | R$ 54,04 (2,01% = 1,99% + R$ 0,49) | R$ 2.636,96 |

São as taxas promocionais da conta nova (1,99% à vista, ~2,99% no 12x). Na conta real, o valor que vale é o do contrato depois dos 3 primeiros meses.

**3. O checkout hospedado tem três exigências.**
- Precisa oferecer o à vista junto: `chargeTypes: ["DETACHED", "INSTALLMENT"]`. Só `INSTALLMENT` dá erro.
- **Sem mandar o cliente**, a página do Asaas pede sozinha e-mail, nome, CPF/CNPJ e celular, depois o endereço e por último o cartão. Tem reCAPTCHA e prazo de 60 minutos. Então a SpaceNode **não precisa** pedir o CPF no próprio cadastro.
- **Mandando um cliente criado pela API**, o Asaas exige que ele já tenha telefone e endereço completo (CEP, número, bairro, cidade). O caminho mais simples é não mandar o cliente e ligar a compra ao usuário pelo `externalReference`.

**4. Estornos**
- Estorno total: devolve as 12 parcelas.
- Estorno parcial: devolve **parcelas inteiras, a partir da primeira**. Pedir R$ 2.018,25 (9 parcelas) estornou as parcelas 1 a 9, e as 10 a 12 continuaram `CONFIRMED`. Para o cliente o efeito no cartão é o mesmo; para o nosso controle, o contrato precisa olhar quantas parcelas sobraram, não quais.
- Estorno parcial no **mesmo dia da compra** é recusado ("só pode ser estornada parcialmente no próximo dia"). O total funciona na hora.
- Estornar um parcelamento já todo estornado dá erro 400, então o webhook de estorno precisa ser idempotente.

**5. Webhooks (receptor local + túnel temporário da Cloudflare)**
- **Compra em 12x:** chegaram 24 eventos em ~5 segundos, 12 `PAYMENT_CREATED` e depois 12 `PAYMENT_CONFIRMED`, um por parcela (`installmentNumber` de 1 a 12, todos com o mesmo `installment`). Cada evento tem `id` próprio, que serve como chave de idempotência.
- **Token:** todos vieram com o header `asaas-access-token` certo. O receptor recusou com 401 um POST sem token.
- **O `externalReference` vem vazio nas parcelas** (`payment.externalReference: null`), mesmo quando é enviado no parcelamento. Para ligar a compra ao usuário, a SpaceNode precisa guardar o id do parcelamento ou do checkout no momento da criação, ou buscar o parcelamento (`GET /v3/installments/{id}`) quando o evento chegar.
- **O cartão vem tokenizado** no evento (`payment.creditCard.creditCardToken`), com bandeira e 4 últimos dígitos. No sandbox a tokenização está ligada. Em produção depende de liberação, mas é o que permitiria renovar no ano seguinte sem o cliente digitar o cartão.
- **Estorno total (3x):** 3 eventos `PAYMENT_REFUNDED`, um por parcela.
- **Chargeback:** simulado em **uma** parcela (`POST /v3/sandbox/payment/{id}/chargeback`), ele abriu a disputa sobre o **parcelamento inteiro**:
  - valor de R$ 2.691;
  - motivo `FRAUD`;
  - prazo de 8 dias para mandar documentos;
  - 12 eventos `PAYMENT_CHARGEBACK_REQUESTED`, com as 12 parcelas em `CHARGEBACK_REQUESTED`.

**O que isso muda no plano:**
- **Ativar o plano:** pelo `PAYMENT_CONFIRMED` com `installmentNumber = 1`. Ignorar as outras 11 confirmações, que chegam juntas, e liberar os meses 2 a 12 pelo cron.
- **Ligar a compra ao usuário:** pela tabela de contratos, com o id do parcelamento gravado ao criar o checkout. Não dá para confiar no `externalReference` das parcelas.
- **Estorno ou chargeback:** o primeiro `PAYMENT_REFUNDED` ou `PAYMENT_CHARGEBACK_REQUESTED` de um parcelamento encerra o contrato. Os demais do mesmo parcelamento não fazem nada.

**Ainda não testado:**
- **Pagamento pela página hospedada:** o reCAPTCHA exige uma pessoa. Falta ver o `CHECKOUT_PAID` e se o `externalReference` do checkout chega nele.
- **Reentrega:** o que acontece quando o receptor responde erro, e a pausa da fila depois de 15 falhas.

## Perguntas para o comercial do Asaas

- Qual é a taxa do cartão por faixa (à vista, 2x–6x, 7x–12x) depois dos 3 primeiros meses, recebendo parcela a parcela?
- Qual é a tarifa de chargeback?
- A tokenização pode ser liberada na abertura da conta? Posso criar a cobrança parcelada do ano seguinte com o cartão tokenizado, sem o cliente presente?
- A nota fiscal de um parcelamento sai uma pelo total ou uma por parcela?
- Existe limite de valor ou de volume para conta nova no cartão parcelado?

## Fontes

- [Asaas: cobrança no cartão](https://www.asaas.com/cobranca-cartao)
- [Asaas: antecipação de recebíveis](https://www.asaas.com/antecipacao-de-recebiveis)
- [Asaas: nota fiscal](https://www.asaas.com/nota-fiscal)
- [Asaas: conta digital](https://www.asaas.com/conta-digital)
- [Asaas: preços e taxas](https://www.asaas.com/precos-e-taxas)
- [Asaas API: criar checkout](https://docs.asaas.com/reference/create-new-checkout)
- [Asaas API: link de pagamento](https://docs.asaas.com/reference/create-a-payments-link)
- [Asaas API: parcelamento no cartão](https://docs.asaas.com/reference/create-installment-with-credit-card)
- [Asaas API: parcelamentos](https://docs.asaas.com/docs/installment-payments)
- [Asaas API: tokenização](https://docs.asaas.com/reference/credit-card-tokenization)
- [Asaas API: estorno de parcelamento](https://docs.asaas.com/reference/refund-installment)
- [Asaas API: eventos de pagamento](https://docs.asaas.com/docs/payment-events)
- [Asaas API: eventos de checkout](https://docs.asaas.com/docs/checkout-events)
- [Asaas API: webhooks](https://docs.asaas.com/docs/webhooks-1)
- [Asaas API: limites](https://docs.asaas.com/reference/api-limits)
- [Asaas API: sandbox](https://docs.asaas.com/docs/sandbox-2)
- [Asaas API: notas fiscais](https://docs.asaas.com/docs/invoices)
- [AbacatePay: taxas do Asaas 2026](https://www.abacatepay.com/blog/taxas-do-asaas)
