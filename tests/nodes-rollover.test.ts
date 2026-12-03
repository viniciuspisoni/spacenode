// Regra dos Nodes.
//
// Setembro/2026: a renovação SOMA ao saldo e o fim da assinatura abre 90 dias
// antes de o saldo expirar. Dezembro/2026 (decidida em 03/12): para
// assinaturas iniciadas a partir da vigência, o saldo do plano expira no
// próprio fim; pacotes avulsos comprados a partir dela valem 12 meses.
//
// Estes testes travam a parte da regra que mora em TypeScript — a data de
// vigência, o prazo de cada regra, a validade dos pacotes e o proporcional do
// upgrade. O resto (soma idempotente, expiração, consumo dos pacotes) é
// plpgsql e é verificado num Postgres de verdade em
// supabase/tests/cumulative_plan_nodes.test.sql e
// supabase/tests/nodes_regra_assinatura.test.sql.

import { describe, expect, it } from 'vitest'
import {
  EXTRA_NODES_VALIDITY_COPY,
  EXTRA_NODES_VALIDITY_MONTHS,
  EXTRA_NODES_VALIDITY_SHORT,
  NODES_GRACE_DAYS,
  NODES_GRACE_COPY,
  NODES_LEGACY_GRACE_COPY,
  NODES_LEGACY_GRACE_PERSONAL_COPY,
  NODES_POLICY_COPY,
  NODES_ROLLOVER_COPY,
  NODES_ROLLOVER_COPY_LANDING,
  NODES_RULE_EFFECTIVE_DATE,
  NODES_RULE_EFFECTIVE_FROM,
  NODES_RULE_EFFECTIVE_LABEL,
  NODES_RULE_EFFECTIVE_SHORT,
  extraNodesExpiry,
  graceDaysLeft,
  graceDeadline,
  isInGracePeriod,
  isLegacyNodesRule,
  packExpiryArgs,
  planNodesDeadline,
  prorationNodes,
  referralNodesExpiry,
} from '@/lib/billing/nodes'
import { PLANS, getPlanById } from '@/lib/plans'

const DAY = 24 * 60 * 60 * 1000

/** Um instante relativo à vigência, em ms. */
const vig = (ms: number) => new Date(NODES_RULE_EFFECTIVE_FROM.getTime() + ms)

describe('data de vigência — uma constante só', () => {
  it('é meia-noite em Brasília do dia escolhido', () => {
    expect(NODES_RULE_EFFECTIVE_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    const [y, m, d] = NODES_RULE_EFFECTIVE_DATE.split('-').map(Number)
    expect(NODES_RULE_EFFECTIVE_FROM.toISOString()).toBe(
      new Date(Date.UTC(y, m - 1, d, 3)).toISOString(),
    )
  })

  it('as duas formas escritas saem da mesma data', () => {
    const [y, m, d] = NODES_RULE_EFFECTIVE_DATE.split('-').map(Number)
    expect(NODES_RULE_EFFECTIVE_SHORT).toBe(
      `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`,
    )
    expect(NODES_RULE_EFFECTIVE_LABEL).toMatch(new RegExp(`^${d} de [a-zç]+ de ${y}$`))
  })

  it('a data escolhida hoje (08/12/2026) é escrita como os Termos pedem', () => {
    // Se a data mudar, este teste muda junto — de propósito: é a data dos Termos.
    expect(NODES_RULE_EFFECTIVE_LABEL).toBe('8 de dezembro de 2026')
    expect(NODES_RULE_EFFECTIVE_SHORT).toBe('08/12/2026')
  })
})

describe('promessa ao usuário', () => {
  it('a frase da landing/billing/FAQ promete o acúmulo sem limite com a assinatura ativa', () => {
    expect(NODES_ROLLOVER_COPY).toBe(
      'Nodes não utilizados acumulam, sem limite, enquanto sua assinatura estiver ativa.'
    )
  })

  it('a contrapartida diz que o saldo do plano expira no fim, sem prazo extra', () => {
    expect(NODES_GRACE_COPY).toBe(
      'Quando a assinatura termina, ao fim do período pago, o saldo do plano expira.'
    )
    expect(NODES_GRACE_COPY).not.toMatch(/\d+ dias/)
  })

  it('a explicação completa é a promessa seguida da contrapartida', () => {
    expect(NODES_POLICY_COPY).toBe(`${NODES_ROLLOVER_COPY} ${NODES_GRACE_COPY}`)
    // A LP do 3.0 ainda importa o nome antigo: ele fala a mesma frase.
    expect(NODES_ROLLOVER_COPY_LANDING).toBe(NODES_POLICY_COPY)
  })

  it('a exceção dos 90 dias cita a data de vigência e o número certo', () => {
    expect(NODES_GRACE_DAYS).toBe(90)
    for (const copy of [NODES_LEGACY_GRACE_COPY, NODES_LEGACY_GRACE_PERSONAL_COPY]) {
      expect(copy).toContain(NODES_RULE_EFFECTIVE_SHORT)
      expect(copy).toContain(`${NODES_GRACE_DAYS} dias`)
    }
  })

  it('a validade dos nodes extras é de 12 meses e vale sem assinatura', () => {
    expect(EXTRA_NODES_VALIDITY_MONTHS).toBe(12)
    expect(EXTRA_NODES_VALIDITY_SHORT).toBe('Válido por 12 meses')
    expect(EXTRA_NODES_VALIDITY_COPY).toContain('12 meses a partir da compra')
    expect(EXTRA_NODES_VALIDITY_COPY).toContain('mesmo sem assinatura ativa')
  })
})

describe('isLegacyNodesRule — quem mantém os 90 dias', () => {
  it('assinatura iniciada antes da vigência: regra de setembro', () => {
    expect(isLegacyNodesRule(vig(-1))).toBe(true)
    expect(isLegacyNodesRule(new Date('2026-07-16T12:00:00Z'))).toBe(true)
  })

  it('iniciada no instante da vigência ou depois: regra de dezembro', () => {
    expect(isLegacyNodesRule(vig(0))).toBe(false)
    expect(isLegacyNodesRule(vig(DAY))).toBe(false)
  })

  it('23h59 de 07/12 em Brasília ainda é antes; 00h00 de 08/12 já é depois', () => {
    // 02:59 UTC = 23:59 do dia anterior em Brasília.
    expect(isLegacyNodesRule(`${NODES_RULE_EFFECTIVE_DATE}T02:59:59Z`)).toBe(true)
    expect(isLegacyNodesRule(`${NODES_RULE_EFFECTIVE_DATE}T03:00:00Z`)).toBe(false)
  })

  it('aceita a data em texto (starts_at do Asaas vem do banco como ISO)', () => {
    expect(isLegacyNodesRule(vig(-DAY).toISOString())).toBe(true)
    expect(isLegacyNodesRule(vig(DAY).toISOString())).toBe(false)
  })

  it('sem data ou data inválida: na dúvida, a regra mais generosa', () => {
    expect(isLegacyNodesRule(null)).toBe(true)
    expect(isLegacyNodesRule(undefined)).toBe(true)
    expect(isLegacyNodesRule('não é data')).toBe(true)
  })
})

describe('planNodesDeadline — o prazo que vai para start_nodes_grace', () => {
  const now = vig(30 * DAY)

  it('regra de setembro: 90 dias depois do fim', () => {
    const end = vig(29 * DAY)
    expect(planNodesDeadline(vig(-60 * DAY), end, now).toISOString())
      .toBe(new Date(end.getTime() + NODES_GRACE_DAYS * DAY).toISOString())
  })

  it('regra de dezembro: o próprio fim da assinatura', () => {
    const end = vig(29 * DAY)
    expect(planNodesDeadline(vig(DAY), end, now).toISOString()).toBe(end.toISOString())
  })

  it('regra de dezembro sem data de fim: expira agora', () => {
    expect(planNodesDeadline(vig(DAY), null, now).toISOString()).toBe(now.toISOString())
    expect(planNodesDeadline(vig(DAY), 'lixo', now).toISOString()).toBe(now.toISOString())
  })

  it('regra de setembro sem data de fim: 90 dias a partir de agora (como antes)', () => {
    expect(planNodesDeadline(vig(-DAY), null, now).toISOString())
      .toBe(new Date(now.getTime() + NODES_GRACE_DAYS * DAY).toISOString())
  })

  it('a data de início decide, não a de fim: assinatura antiga encerrada depois da vigência', () => {
    // Os 4 assinantes atuais: começaram antes, vão acabar depois — 90 dias.
    const end = vig(200 * DAY)
    expect(graceDaysLeft(planNodesDeadline(vig(-100 * DAY), end, end), end)).toBe(NODES_GRACE_DAYS)
  })

  it('o fim pode vir em texto (ends_at do contrato anual)', () => {
    const end = vig(365 * DAY)
    expect(planNodesDeadline(vig(DAY).toISOString(), end.toISOString(), end).toISOString())
      .toBe(end.toISOString())
  })
})

describe('extraNodesExpiry — validade dos pacotes avulsos', () => {
  it('comprado antes da vigência: sem validade (null → a RPC grava infinity)', () => {
    expect(extraNodesExpiry(vig(-1))).toBeNull()
  })

  it('comprado a partir da vigência: 12 meses depois, no mesmo dia e hora', () => {
    expect(extraNodesExpiry(vig(0))?.toISOString()).toBe(
      new Date(Date.UTC(
        NODES_RULE_EFFECTIVE_FROM.getUTCFullYear() + 1,
        NODES_RULE_EFFECTIVE_FROM.getUTCMonth(),
        NODES_RULE_EFFECTIVE_FROM.getUTCDate(),
        NODES_RULE_EFFECTIVE_FROM.getUTCHours(),
      )).toISOString(),
    )
    expect(extraNodesExpiry(new Date('2027-03-15T18:30:00Z'))?.toISOString())
      .toBe('2028-03-15T18:30:00.000Z')
  })

  it('29/02 vira 28/02 do ano seguinte, nunca 01/03', () => {
    expect(extraNodesExpiry(new Date('2028-02-29T12:00:00Z'))?.toISOString())
      .toBe('2029-02-28T12:00:00.000Z')
  })

  it('31 do mês segue no último dia do mesmo mês um ano depois', () => {
    expect(extraNodesExpiry(new Date('2027-12-31T23:00:00Z'))?.toISOString())
      .toBe('2028-12-31T23:00:00.000Z')
  })

  it('indicação segue a validade dos pacotes (proposta ao dono)', () => {
    expect(referralNodesExpiry(vig(-1))).toBeNull()
    expect(referralNodesExpiry(vig(DAY))?.toISOString()).toBe(extraNodesExpiry(vig(DAY))?.toISOString())
  })
})

describe('packExpiryArgs — o 4º parâmetro das RPCs só quando há validade', () => {
  it('sem validade, não manda nada: a chamada funciona com a função antiga ou a nova', () => {
    expect(packExpiryArgs(null)).toEqual({})
  })

  it('com validade, manda expires_at_input em ISO', () => {
    const d = new Date('2027-12-08T03:00:00Z')
    expect(packExpiryArgs(d)).toEqual({ expires_at_input: '2027-12-08T03:00:00.000Z' })
  })
})

describe('graceDeadline — 90 dias a partir do FIM da assinatura', () => {
  const now = new Date('2026-09-10T12:00:00.000Z')

  it('conta a partir do fim da assinatura quando o Stripe informa a data', () => {
    const endedAt = new Date('2026-09-01T00:00:00.000Z')
    expect(graceDeadline(endedAt, now).toISOString()).toBe('2026-11-30T00:00:00.000Z')
  })

  it('cai para "agora" quando o evento não traz ended_at nem canceled_at', () => {
    expect(graceDeadline(null, now).toISOString()).toBe('2026-12-09T12:00:00.000Z')
  })

  it('assinatura encerrada por inadimplência não ganha validade extra', () => {
    // O período acabou 20 dias atrás: contar de "agora" daria 110 dias de saldo.
    const endedAt = new Date(now.getTime() - 20 * DAY)
    const deadline = graceDeadline(endedAt, now)
    expect(graceDaysLeft(deadline, now)).toBe(NODES_GRACE_DAYS - 20)
  })

  it('ignora data inválida em vez de gerar um prazo NaN', () => {
    expect(graceDeadline(new Date('não é data'), now).toISOString())
      .toBe('2026-12-09T12:00:00.000Z')
  })

  it('cada encerramento abre uma janela NOVA, contada do próprio encerramento', () => {
    // Cancelou, reassinou (o grant zera o prazo) e cancelou de novo 40 dias
    // depois: a segunda janela nasce inteira do segundo encerramento, não do
    // que sobrava da primeira.
    const primeiroFim = new Date('2026-09-10T00:00:00.000Z')
    const segundoFim  = new Date('2026-10-20T00:00:00.000Z')

    const primeiraJanela = graceDeadline(primeiroFim, primeiroFim)
    const segundaJanela  = graceDeadline(segundoFim, segundoFim)

    expect(graceDaysLeft(segundaJanela, segundoFim)).toBe(NODES_GRACE_DAYS)
    expect(segundaJanela.getTime()).toBeGreaterThan(primeiraJanela.getTime())
  })
})

describe('graceDaysLeft / isInGracePeriod', () => {
  const now = new Date('2026-09-10T12:00:00.000Z')

  it('sem prazo (assinatura ativa, ou reassinatura) o saldo não tem validade', () => {
    expect(isInGracePeriod(null, now)).toBe(false)
    expect(isInGracePeriod(undefined, now)).toBe(false)
    expect(graceDaysLeft(null, now)).toBe(0)
  })

  it('prazo no futuro: dentro da janela, com os dias arredondados pra cima', () => {
    const deadline = new Date(now.getTime() + 9.2 * DAY).toISOString()
    expect(isInGracePeriod(deadline, now)).toBe(true)
    expect(graceDaysLeft(deadline, now)).toBe(10)
  })

  it('prazo vencido: fora da janela e sem dias restantes (nunca negativo)', () => {
    const deadline = new Date(now.getTime() - 3 * DAY).toISOString()
    expect(isInGracePeriod(deadline, now)).toBe(false)
    expect(graceDaysLeft(deadline, now)).toBe(0)
  })
})

describe('prorationNodes — upgrade no meio do ciclo', () => {
  const pro = getPlanById('pro')!

  it('credita a mesma fração de mês que a fatura de proporcional cobrou', () => {
    // Metade de uma mensalidade do Pro paga → metade dos nodes do Pro.
    const half = (pro.monthlyPrice * 100) / 2
    expect(prorationNodes(half, pro.monthlyPrice * 100, pro.nodes)).toBe(pro.nodes / 2)
  })

  it('downgrade não credita nada (fatura sem cobrança) e não mexe no saldo', () => {
    expect(prorationNodes(0, pro.monthlyPrice * 100, pro.nodes)).toBe(0)
    expect(prorationNodes(null, pro.monthlyPrice * 100, pro.nodes)).toBe(0)
    expect(prorationNodes(undefined, pro.monthlyPrice * 100, pro.nodes)).toBe(0)
  })

  it('nunca credita mais que um mês do plano novo, por maior que seja a fatura', () => {
    const huge = pro.monthlyPrice * 100 * 12
    expect(prorationNodes(huge, pro.monthlyPrice * 100, pro.nodes)).toBe(pro.nodes)
  })

  it('preço de referência ausente ou zerado não vira divisão por zero', () => {
    expect(prorationNodes(5000, 0, pro.nodes)).toBe(0)
    expect(Number.isFinite(prorationNodes(5000, 0, pro.nodes))).toBe(true)
  })

  it('devolve inteiro para todo plano do catálogo — nodes não são fracionários', () => {
    for (const plan of PLANS) {
      const nodes = prorationNodes(plan.monthlyPrice * 100 / 3, plan.monthlyPrice * 100, plan.nodes)
      expect(Number.isInteger(nodes)).toBe(true)
      expect(nodes).toBeGreaterThan(0)
      expect(nodes).toBeLessThanOrEqual(plan.nodes)
    }
  })
})
