// lib/billing/nodes.ts
//
// Regra dos Nodes — fonte única.
//
// REGRA DE DEZEMBRO/2026 (decidida pelo dono em 03/12/2026), para toda
// assinatura iniciada a partir de NODES_RULE_EFFECTIVE_FROM:
//
//   • Nodes do plano acumulam SEM LIMITE enquanto a assinatura está ativa:
//     cada renovação soma os nodes do plano ao que sobrou.
//   • Acabou a assinatura, no fim do período pago, o saldo do plano expira na
//     hora. Sem prazo depois do fim, sem congelamento, sem janela de volta.
//   • Nodes extras (pacotes avulsos) comprados a partir da vigência valem
//     EXTRA_NODES_VALIDITY_MONTHS meses a contar da compra e podem ser usados
//     sem assinatura ativa. Os comprados antes seguem sem validade.
//   • Nodes de indicação também viram pacote e seguem a mesma validade
//     (proposta ao dono — ver referralNodesExpiry).
//
// REGRA DE SETEMBRO/2026 (2026-09-10), que continua valendo para assinaturas
// iniciadas ANTES da vigência — os assinantes atuais do Stripe:
//
//   • Encerrada a assinatura, o saldo segue gastável por NODES_GRACE_DAYS dias
//     contados do fim. Reassinou dentro do prazo: o saldo é preservado e o
//     prazo some (grant_plan_nodes zera profiles.nodes_expire_at).
//
// O que decide é a data de INÍCIO da assinatura que acabou: o start_date da
// assinatura do Stripe ou o starts_at do contrato anual do Asaas. Ver
// planNodesDeadline. No banco as duas regras são a mesma mecânica:
// start_nodes_grace grava o prazo em profiles.nodes_expire_at, e a regra nova
// é só um prazo igual ao próprio fim da assinatura.
//
// O consumo por ferramenta é o mesmo de sempre — nada aqui mexe em custo de
// geração. Quem soma é grant_plan_nodes (idempotente pela chave do Stripe);
// quem expira é expire_stale_plan_nodes / a checagem preguiçosa no consumo.
//
// As constantes de texto vivem aqui porque a mesma frase aparece na landing,
// no billing, no FAQ, no Nodi e nos Termos. Uma frase, um lugar.

const MONTHS_PT = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
] as const

/**
 * Dia em que a regra de dezembro/2026 passa a valer, em Brasília. É a ÚNICA
 * data da regra: o código (planNodesDeadline, extraNodesExpiry) e o
 * "Atualizado em" dos Termos (NODES_RULE_EFFECTIVE_LABEL) saem daqui.
 *
 * Tem de ser o dia do deploy ou depois dele. Quem assina a partir desta data
 * perde os 90 dias; se o deploy atrasar, quem assinar entre a data e o deploy
 * teria aceitado os Termos antigos. Deploy atrasou → empurre a data.
 */
export const NODES_RULE_EFFECTIVE_DATE = '2026-12-07'

/** O instante da vigência: 00:00 em Brasília (UTC−3, sem horário de verão). */
export const NODES_RULE_EFFECTIVE_FROM = new Date(`${NODES_RULE_EFFECTIVE_DATE}T00:00:00-03:00`)

/** "7 de dezembro de 2026" — como os Termos escrevem a data. */
export const NODES_RULE_EFFECTIVE_LABEL = (() => {
  const [y, m, d] = NODES_RULE_EFFECTIVE_DATE.split('-').map(Number)
  return `${d} de ${MONTHS_PT[m - 1]} de ${y}`
})()

/** "07/12/2026" — como as telas escrevem a data. */
export const NODES_RULE_EFFECTIVE_SHORT = NODES_RULE_EFFECTIVE_DATE.split('-').reverse().join('/')

/** Dias de saldo depois do fim, só para assinaturas iniciadas antes da vigência. */
export const NODES_GRACE_DAYS = 90

/** O mesmo número por extenso — os Termos pedem a forma "90 (noventa) dias". */
export const NODES_GRACE_DAYS_WRITTEN = 'noventa'

/** Validade dos nodes extras comprados a partir da vigência, em meses. */
export const EXTRA_NODES_VALIDITY_MONTHS = 12

/** O mesmo número por extenso, para os Termos. */
export const EXTRA_NODES_VALIDITY_MONTHS_WRITTEN = 'doze'

/** A promessa, como o usuário lê. Landing, billing, FAQ, app. */
export const NODES_ROLLOVER_COPY =
  'Nodes não utilizados acumulam, sem limite, enquanto sua assinatura estiver ativa.'

/** A contrapartida, sempre junto da promessa onde houver espaço. */
export const NODES_GRACE_COPY =
  'Quando a assinatura termina, ao fim do período pago, o saldo do plano expira.'

/** As duas frases juntas — a explicação completa da política, em um lugar só. */
export const NODES_POLICY_COPY = `${NODES_ROLLOVER_COPY} ${NODES_GRACE_COPY}`

/** A exceção de quem já assinava — billing e Nodi, onde há espaço para ela. */
export const NODES_LEGACY_GRACE_COPY =
  `Assinaturas iniciadas antes de ${NODES_RULE_EFFECTIVE_SHORT} mantêm o saldo por ` +
  `${NODES_GRACE_DAYS} dias depois do fim.`

/** A mesma exceção, dita a quem ela vale (billing de um assinante antigo). */
export const NODES_LEGACY_GRACE_PERSONAL_COPY =
  `Sua assinatura começou antes de ${NODES_RULE_EFFECTIVE_SHORT}: quando ela terminar, ` +
  `o saldo do plano segue disponível por mais ${NODES_GRACE_DAYS} dias.`

/** Validade dos nodes extras, numa linha (card de compra, extrato). */
export const EXTRA_NODES_VALIDITY_SHORT = `Válido por ${EXTRA_NODES_VALIDITY_MONTHS} meses`

/** Validade dos nodes extras, a frase inteira. */
export const EXTRA_NODES_VALIDITY_COPY =
  `Nodes extras valem ${EXTRA_NODES_VALIDITY_MONTHS} meses a partir da compra e podem ser usados ` +
  'mesmo sem assinatura ativa.'

/**
 * @deprecated A landing já fala a frase única (NODES_POLICY_COPY). O nome fica
 * porque a LP do 3.0 (components/landing3/Lp3.tsx) importa ele e está em
 * lançamento; depois de 07/12 dá para trocar o import e apagar isto.
 */
export const NODES_ROLLOVER_COPY_LANDING = NODES_POLICY_COPY

function toValidDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null
  const d = value instanceof Date ? value : new Date(value)
  return Number.isFinite(d.getTime()) ? d : null
}

/**
 * A assinatura que começou em `startedAt` segue a regra de setembro (90 dias
 * depois do fim)? Começou antes da vigência → sim.
 *
 * Sem data de início, também sim: na dúvida, a regra mais generosa. Na
 * prática não acontece (o Stripe sempre manda start_date e todo contrato do
 * Asaas tem starts_at), mas errar para o lado do cliente é o lado seguro.
 */
export function isLegacyNodesRule(startedAt: Date | string | null | undefined): boolean {
  const start = toValidDate(startedAt)
  return start === null || start.getTime() < NODES_RULE_EFFECTIVE_FROM.getTime()
}

/**
 * Prazo do saldo do plano quando a assinatura acaba — o valor que vai para
 * start_nodes_grace.
 *
 *  • regra de setembro (início antes da vigência): NODES_GRACE_DAYS depois do
 *    fim, ver graceDeadline;
 *  • regra de dezembro: o próprio fim. Com o fim já no passado (assinatura
 *    encerrada por inadimplência), o saldo expira na hora — o evento chegar
 *    tarde não dá prazo a ninguém.
 */
export function planNodesDeadline(
  startedAt: Date | string | null | undefined,
  endedAt: Date | string | null | undefined,
  now: Date = new Date(),
): Date {
  const end = toValidDate(endedAt)
  if (isLegacyNodesRule(startedAt)) return graceDeadline(end, now)
  return end ?? now
}

/** Soma meses no calendário (UTC). 31/01 + 1 mês = 28/02 ou 29/02, nunca 03/03. */
function addMonthsUTC(date: Date, months: number): Date {
  const d = new Date(date.getTime())
  const day = d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() + months)
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(day, lastDay))
  return d
}

/**
 * Vencimento de um pacote de nodes extras comprado em `purchasedAt`.
 *
 * Antes da vigência: null, ou seja, sem validade (add_lumen_pack grava
 * 'infinity', como sempre). A partir dela: EXTRA_NODES_VALIDITY_MONTHS meses
 * depois da compra.
 *
 * O null também é o que deixa o deploy seguro antes da migration: até a
 * vigência o webhook chama add_lumen_pack com os 3 parâmetros de sempre, que
 * existem nas duas versões da função. Ver packExpiryArgs.
 */
export function extraNodesExpiry(purchasedAt: Date = new Date()): Date | null {
  if (purchasedAt.getTime() < NODES_RULE_EFFECTIVE_FROM.getTime()) return null
  return addMonthsUTC(purchasedAt, EXTRA_NODES_VALIDITY_MONTHS)
}

/**
 * Vencimento dos nodes de indicação concedidos em `grantedAt`.
 *
 * PROPOSTA ao dono (03/12/2026): o prêmio de indicação já é um pacote
 * (lumen_packs com source_type 'referral'), então segue a validade dos
 * pacotes. Se ele preferir manter sem validade, basta devolver null aqui e
 * desfazer o texto da indicação nos Termos (cláusula 5) e em docs/PARCEIRAS.md.
 */
export function referralNodesExpiry(grantedAt: Date = new Date()): Date | null {
  return extraNodesExpiry(grantedAt)
}

/** O 4º parâmetro de add_lumen_pack / grant_referral_nodes, só quando há vencimento. */
export function packExpiryArgs(expiresAt: Date | null): { expires_at_input?: string } {
  return expiresAt ? { expires_at_input: expiresAt.toISOString() } : {}
}

/**
 * Fim da janela de validade da regra de SETEMBRO: `NODES_GRACE_DAYS` depois do
 * fim da assinatura. Quem decide se ela vale é planNodesDeadline; chamar isto
 * direto é dar os 90 dias sem olhar a data de início.
 *
 * O `customer.subscription.deleted` chega no fim do período já pago (o
 * cancelamento no portal é sempre "ao fim do ciclo"), então `endedAt` costuma
 * ser ~agora. Ele é respeitado mesmo assim porque o Stripe também cancela
 * assinaturas por inadimplência, e nesse caso o fim do período é no passado —
 * contar a partir de "agora" daria validade maior do que a regra promete.
 *
 * É também o que faz a janela NOVA de uma reassinatura encerrada nascer do
 * encerramento NOVO: cada cancelamento traz o próprio `endedAt`.
 */
export function graceDeadline(endedAt: Date | null | undefined, now: Date = new Date()): Date {
  const base = endedAt && Number.isFinite(endedAt.getTime()) ? endedAt : now
  return new Date(base.getTime() + NODES_GRACE_DAYS * 24 * 60 * 60 * 1000)
}

/** Dias inteiros que ainda faltam até `deadline` (0 se já venceu). */
export function graceDaysLeft(deadline: Date | string | null | undefined, now: Date = new Date()): number {
  if (!deadline) return 0
  const end = deadline instanceof Date ? deadline : new Date(deadline)
  if (!Number.isFinite(end.getTime())) return 0
  return Math.max(0, Math.ceil((end.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)))
}

/** O saldo mensal está dentro da janela de validade pós-cancelamento (só a
 *  regra de setembro abre uma; na de dezembro o prazo é o próprio fim)? */
export function isInGracePeriod(
  expiresAt: string | Date | null | undefined,
  now: Date = new Date()
): boolean {
  if (!expiresAt) return false
  const end = expiresAt instanceof Date ? expiresAt : new Date(expiresAt)
  return Number.isFinite(end.getTime()) && end.getTime() > now.getTime()
}

/**
 * Nodes a creditar numa troca de plano no meio do ciclo (upgrade).
 *
 * O Stripe cobra o proporcional na hora e emite uma fatura com
 * `billing_reason = 'subscription_update'`. Sem isto, quem paga o upgrade no
 * dia 10 fica com o saldo do plano antigo até a próxima renovação — pagou e
 * não recebeu.
 *
 * A conta é a mais simples que respeita o dinheiro: creditamos a MESMA fração
 * de um mês do plano novo que a fatura cobrou. Pagou 40% de uma mensalidade
 * do Pro → 40% dos nodes do Pro.
 *
 * Downgrade não credita nada: a fatura proporcional é crédito na conta do
 * Stripe (amount_paid = 0), e o saldo acumulado que o usuário já tem
 * permanece intocado — o rebaixamento vale a partir da próxima renovação.
 *
 * Teto de um mês do plano novo: uma fatura fora do padrão (várias mudanças no
 * mesmo ciclo, quantidade > 1) nunca vira um grant desproporcional.
 */
export function prorationNodes(
  amountPaidCents: number | null | undefined,
  monthlyPriceCents: number,
  planNodes: number
): number {
  if (!amountPaidCents || amountPaidCents <= 0) return 0
  if (!monthlyPriceCents || monthlyPriceCents <= 0) return 0
  const ratio = Math.min(1, amountPaidCents / monthlyPriceCents)
  return Math.min(planNodes, Math.round(planNodes * ratio))
}
