# Plano anual parcelado: comparativo de caminhos

Estudo de 30/11/2026. Nada foi implementado.

## O problema

Hoje o anual sai pelo Stripe em uma cobrança só, no cartão e à vista:

| Plano | Anual | Equivale a |
|---|---|---|
| Essence | R$ 1.341 | R$ 111,75/mês |
| Pro | R$ 2.691 | R$ 224,25/mês |
| Studio | R$ 4.491 | R$ 374,25/mês |

No Brasil, quem compra um valor desses espera ver "em até 12x". Pelo que a documentação do Stripe mostra, ele não parcela cartão no Brasil. A página de parcelamento lista só a Mastercard Installments, o México e o Japão. As fontes de 2023 a 2026 dizem a mesma coisa. **Vale confirmar com o suporte do Stripe**, porque é o único ponto que ainda pode mudar a conclusão.

## Três caminhos

### A. Gateway brasileiro só para o anual parcelado

Mantém o Stripe para o mensal e os pacotes de nodes. O anual parcelado passa por outro gateway.

| Gateway | Cartão parcelado (7x–12x) | Recebimento | Observação |
|---|---|---|---|
| Asaas | 3,99% + R$ 0,49 (2x–6x: 3,49%) | uma parcela a cada 32 dias; antecipação a partir de 1,25% ao mês | Até 21x no cartão; taxas públicas |
| Pagar.me | Tabela promocional de 2x a 12x; tabela padrão não publicada | Negociado | Precisa proposta comercial |
| Mercado Pago | 12x entre ~9% e ~20%, dependendo do plano | Varia por plano | A assinatura (preapproval) não mostra parcelamento do anual |
| Vindi | Cartão a partir de 2,75%; mensalidade de ~R$ 299 | 14 ou 30 dias | Feita para recorrência; precisa proposta |
| Iugu | Cartão 3,34% + R$ 0,40 | Negociado | Parcelas máximas configuráveis por plano |

Os números vêm de páginas públicas e comparativos de 2025–2026, que nem sempre batem entre si. Antes de decidir, peça proposta a 2 ou 3 deles.

**Quanto custa parcelar em 12x sem juros para o cliente.** O cálculo usa a taxa do Asaas (3,99% + R$ 0,49) e antecipação de 1,5% ao mês sobre o prazo médio de 6,5 meses, para receber tudo de uma vez:

| Plano | Custo no Stripe à vista* | Custo em 12x sem juros | Líquido | R$ por node líquido |
|---|---|---|---|---|
| Essence | ~R$ 54 | ~R$ 185 (13,8%) | R$ 1.156 | 0,120 |
| Pro | ~R$ 108 | ~R$ 370 (13,8%) | R$ 2.321 | 0,107 |
| Studio | ~R$ 180 | ~R$ 618 (13,8%) | R$ 3.873 | 0,081 |

\* Estimativa com 3,99% + R$ 0,39 por cobrança; conferir a taxa real no Dashboard do Stripe.

Sem antecipar (recebendo uma parcela por mês), o custo cai para ~4%. Mesmo assim, o dinheiro entra no mesmo ritmo do mensal.

Com antecipação, parcelar custa cerca de **10 pontos a mais** que o anual à vista. Somados aos 25% de desconto, o anual parcelado sai ~35% abaixo do mensal. O Studio fica em ~R$ 0,081 por node, perto do piso de R$ 0,0729 que segura a margem de 50%.

**O que dá trabalho:**
- um segundo sistema de cobrança, com seus próprios avisos de pagamento, crédito de nodes, cancelamento, estorno e nota fiscal;
- o checkout e a tela de assinatura precisam saber que aquele cliente não está no Stripe;
- renovação anual e troca de plano ficam em dois lugares.

#### Gateways em detalhe (segunda rodada, 30/11)

Lidos nas páginas oficiais de preço e nas docs de API. Custo calculado sobre o **Pro anual (R$ 2.691) em 12x sem juros para o cliente**:

| Gateway | Taxa publicada para 12x | Recebendo 1 parcela por mês | Recebendo tudo antecipado | Renova o anual parcelado sozinho? |
|---|---|---|---|---|
| **Asaas** | 3,99% + R$ 0,49 (7x–12x; taxa única sobre o total); antecipação automática 1,15% ao mês | ~R$ 108 (uma parcela a cada 32 dias) | ~R$ 309 | **Não.** A assinatura `YEARLY` cobra o valor cheio; parcelamento é outro recurso (`/v3/installments`). Renovar exige um agendador nosso + cartão tokenizado (tokenização liberada pelo suporte) |
| **Efí** | 4,39% (7x–12x, recebendo parcelado) ou 3,49% + 1,29% por parcela antecipada | ~R$ 118 (uma parcela a cada 31 dias) | ~R$ 320 | **Não confirmado.** Planos anuais existem (`interval` 12 meses), mas a doc mostra `parcel: 1` nas cobranças recorrentes |
| **iugu** | Sob consulta (sem página de preços) | — | — | **Talvez.** O plano tem `invoice_max_installments` (exige a função "Parcelas" ativa na conta) e há uma receita "Assinatura Parcelada via API". É o único com campo nativo |
| **Pagar.me** | Essencial: 12x a 20,95%, à vista 4,19% (oferta Black Friday) | — | ~R$ 564 | **Não.** A doc diz: "O número de parcelas deverá ser 1 em recorrências" |
| **Vindi** | Cartão a partir de 2,75% (30 dias) + R$ 0,39 + antifraude R$ 0,40; mensalidade a partir de **R$ 299** | — | — | **Não confirmado** (a referência da API não abriu) |
| **PagBank** | Online: 3,99% + R$ 0,40 (30 dias); parcelado online não publicado | — | — | **Não.** Recorrência só mensal pelo que a página mostra; o FAQ separa recorrência de parcelamento |
| **Mercado Pago** | Página oficial bloqueada (403); terceiros falam em 9% a 20% no 12x | — | — | **Não confirmado.** Assinatura anual existe, parcelamento nela não aparece |

Comparação: o anual à vista no Stripe custa ~R$ 108.

**O que muda com o detalhe:**

1. **Nenhum gateway documenta a renovação anual parcelada automática.** Nos que dão para usar (Asaas, Efí), o primeiro ano parcelado é uma cobrança avulsa em 12x. Na renovação, nós criamos outra cobrança em 12x com o cartão guardado, ou o cliente passa de novo pelo checkout.
2. **Recebendo uma parcela por mês, o parcelado custa quase o mesmo que o Stripe à vista** (~4% no Asaas e na Efí). E tem uma vantagem sobre o caminho C: quem garante as 12 parcelas é o banco do cliente, então o cliente não consegue parar de pagar no meio do ano.
3. **Antecipar é o que fica caro** (~R$ 310 no Pro). Os nodes já são creditados todo mês, então receber mês a mês combina com a regra de crédito e dispensa a antecipação.
4. **Pagar.me e Vindi saem da lista**: um proíbe parcelas em recorrência e cobra 20,95% no 12x, o outro tem mensalidade de R$ 299. O Mercado Pago não publica a tabela oficial.

**Lista curta:**
- **Asaas**: taxas públicas, NFS-e nativa, antifraude grátis, webhooks e estorno sem custo. Precisa pedir a liberação da tokenização ao suporte.
- **Efí**: taxa parcelada publicada (4,39%) e link de pagamento pronto para planos.
- **iugu**: pedir proposta, por ser o único com parcelamento declarado no próprio plano.

Perguntas para mandar aos três antes de escolher:
- O plano anual pode renovar em 12x automaticamente? Se não, posso gerar a cobrança parcelada com o cartão tokenizado todo ano?
- Qual é a taxa por faixa (2x–6x e 7x–12x) recebendo parcela a parcela? Existe taxa fixa por parcela?
- O cliente escolhe o número de parcelas no checkout hospedado?
- Qual é a tarifa de chargeback e quanto tempo leva o cadastro da conta PJ?

#### Guru (Digital Manager Guru)

O Guru **não é gateway**. É uma camada de checkout e assinatura que roda em cima de um gateway escolhido por nós: Stripe, Asaas, iugu, Vindi, Mercado Pago, PagBank, Cielo, Getnet, EBANX e outros, mais de 25 opções. Ele diz: "A Guru não transaciona o pagamento nem cobra taxas por transação".

- **Preço:** mensalidade em euro, sem comissão sobre vendas. Aprendiz €49,90/mês (600 vendas/mês), Discípulo €124,90 (1.500), Mestre €249,90 (5.000), Monge €499,90 (18.000). No anual sai 17% mais barato. O limite conta todas as transações, inclusive as recusadas.
- **Taxa do cartão e do parcelamento:** é a do gateway por baixo, negociada direto com ele.
- **Assinatura anual parcelada:** planos com intervalo de anos existem, e a oferta tem "regras de parcelamento" que "são aplicados à assinatura". Pode ser a renovação anual em 12x que nenhum gateway sozinho documenta, mas **a doc não confirma que o 12x se repete a cada renovação**. Perguntar ao Guru.
- **Integração:** webhooks de assinatura (2 no plano Aprendiz), API REST, checkout hospedado e personalizável com domínio próprio, Pix e boleto, retentativas e aviso de cartão vencendo. Emite nota fiscal, mas não diz por qual emissor. A doc da API não abriu, então os nomes dos eventos não foram conferidos.
- **Público:** feito para infoprodutos e recorrência; o site cita SaaS e diz "Ideal para quem já fatura +R$50 mil/mês".

**Onde ele se encaixa:**
- Com o **Stripe por baixo**, o Guru não resolve nada: o Stripe continua sem parcelar no Brasil.
- Com **Asaas ou iugu por baixo**, o Guru cuidaria do checkout, da renovação e das retentativas. Assim a SpaceNode não precisaria montar o próprio agendador da renovação parcelada. O custo é a mensalidade (~€50 a €125, algo entre R$ 300 e R$ 800) mais a taxa do gateway, e mais uma peça entre o checkout e o crédito de nodes.
- Só compensa se o Guru confirmar que renova o anual em 12x com o gateway escolhido. Sem isso, Asaas ou Efí direto fazem o mesmo, mais barato.

### B. Parcelamento com juros para o cliente

O gateway cobra à vista e o banco do cliente parcela com juros ("parcelado emissor"). Para a SpaceNode custa o mesmo que o à vista, mas o cliente paga juros altos (a média do cartão parcelado passa de 100% ao ano). Ainda assim precisa de outro gateway, e "12x com juros" vende pouco.

### C. Anual com pagamento mensal, no próprio Stripe (recomendado)

Cria um preço mensal com o valor do anual (por exemplo, Pro a R$ 224,25/mês) e compromisso de 12 meses, usando o que o Stripe já tem (assinatura mensal + agenda de 12 ciclos). Para o cliente, o efeito é o mesmo de um parcelado em 12x sem juros:
- paga R$ 224,25 por mês;
- não compromete o limite inteiro do cartão de uma vez, o que é uma vantagem sobre o parcelado.

Para a SpaceNode:
- custa o mesmo que o mensal (~4% por cobrança, sem antecipação);
- não muda de gateway, de webhook nem de tela de assinatura;
- o crédito de nodes já é mensal, como no plano mensal de hoje;
- o risco é o cliente parar de pagar antes dos 12 meses. Isso se resolve nos Termos (multa ou cobrança do saldo restante) e com o Smart Retries que já está ligado.

## Recomendação

1. **Primeiro, perguntar ao suporte do Stripe** se o parcelamento de cartão no Brasil existe para a conta. Se existir, o resto do estudo cai.
2. **Se não existir, fazer o caminho C**: "Anual em 12x de R$ 224,25" no próprio Stripe. É o mais barato, não traz um segundo gateway e mantém a margem do Studio longe do piso.
3. Se o objetivo for **receita garantida** (o cliente não pode parar no meio do ano), o caminho A com **Asaas ou Efí recebendo parcela a parcela** custa ~4%, quase o mesmo que o Stripe. O preço é um segundo sistema de cobrança e uma renovação anual montada por nós. Antes, mandar as perguntas acima aos três da lista curta.

Antes de anunciar parcelamento na LP ou na landing:
- revisar os Termos (compromisso de 12 meses, cancelamento e o direito de arrependimento de 7 dias do CDC);
- só pôr "em até 12x" no texto quando o checkout estiver de fato cobrando assim.

## Fontes

- [Stripe Docs: Installments](https://docs.stripe.com/payments/installments)
- [Digital Manager Guru: integração Stripe](https://docs.digitalmanager.guru/integracoes/stripe)
- [Reclame Aqui: PIX e Parcelamento no Stripe](https://www.reclameaqui.com.br/stripe/pix-e-parcelamento-quando-estarao-disponiveis_xfAwt61Xg7GqFuUR/)
- [AbacatePay: taxas do Asaas 2026](https://www.abacatepay.com/blog/taxas-do-asaas)
- [Asaas: antecipação de recebíveis](https://www.asaas.com/antecipacao-de-recebiveis)
- [Asaas: formas de pagamento](https://central.ajuda.asaas.com/hc/pt-br/articles/31689121385627-Quais-as-formas-de-pagamento-dispon%C3%ADveis-para-cobran%C3%A7as)
- [Pagar.me: regulamento Best Friday](https://www.pagar.me/regulamento-best-friday)
- [Calculadora de Taxas: Mercado Pago nov/2026](https://www.calculadoradetaxas.com.br/mercado-pago/taxas)
- [Mercado Pago Developers: assinaturas com plano](https://www.mercadopago.com.br/developers/pt/docs/subscriptions/integration-configuration/subscription-associated-plan)
- [Vindi: preços](https://vindi.com.br/precos/)
- [iugu: cobrança recorrente](https://dev.iugu.com/docs/cobran%C3%A7a-recorrente-assinaturas)
- [Nação Digital: gateways 2026](https://nacao.digital/blog/como-escolher-gateway-de-pagamento/)
- [Asaas: cobrança no cartão](https://www.asaas.com/cobranca-cartao)
- [Asaas API: criar assinatura](https://docs.asaas.com/reference/create-new-subscription)
- [Asaas API: parcelamento no cartão](https://docs.asaas.com/reference/create-installment-with-credit-card)
- [Efí: tarifas](https://sejaefi.com.br/tarifas)
- [Efí API: assinaturas](https://dev.efipay.com.br/docs/api-cobrancas/assinatura)
- [Pagar.me: ofertas](https://pagar.me/ofertas)
- [Pagar.me API: criar plano](https://docs.pagar.me/reference/criar-plano-1)
- [PagBank: taxas](https://pagbank.com.br/taxas)
- [PagBank API: objeto plano](https://developer.pagbank.com.br/reference/objeto-plano)
- [Mercado Pago Developers: assinaturas](https://www.mercadopago.com.br/developers/pt/docs/subscriptions)
- [iugu: recorrência](https://www.iugu.com/iugu-recorrencia)
- [Guru: preços](https://digitalmanager.guru/pricing)
- [Guru: documentação (checkout e assinaturas)](https://docs.digitalmanager.guru)
