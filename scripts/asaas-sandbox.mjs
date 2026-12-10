// Protótipo do anual parcelado no SANDBOX do Asaas (docs/ASAAS-ANUAL-PARCELADO.md).
//
// Só fala com https://api-sandbox.asaas.com e recusa chave de produção.
// A chave vem de ASAAS_SANDBOX_API_KEY no .env.local (nunca é impressa).
//
// Uso:
//   node scripts/asaas-sandbox.mjs ping
//   node scripts/asaas-sandbox.mjs checkout [--plan pro] [--max 12] [--sem-cliente]
//   node scripts/asaas-sandbox.mjs parcelar [--plan pro] [--parcelas 12]
//   node scripts/asaas-sandbox.mjs ver <installmentId>
//   node scripts/asaas-sandbox.mjs estornar <installmentId> [valor]
//   node scripts/asaas-sandbox.mjs taxas
//   node scripts/asaas-sandbox.mjs assinar [--plan pro] [--ciclo MONTHLY] [--forma CREDIT_CARD|PIX] [--recusar]
//   node scripts/asaas-sandbox.mjs raw <METHOD> <rota> [json]
//   (no Git Bash, rode com MSYS_NO_PATHCONV=1 para a rota não virar caminho do Windows)
//
// `checkout` cria a página hospedada (para pagar no navegador e ver o que ela
// pede). `parcelar` cria o parcelamento direto pela API com cartão de teste,
// para ver na hora como as 12 parcelas nascem (status e vencimentos).

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BASE = 'https://api-sandbox.asaas.com/v3'

// Valores de lib/plans.ts (anual). Copiados para o script rodar sem build.
const PLANS = {
  essence: { name: 'Essence', annualTotal: 1341 },
  pro:     { name: 'Pro',     annualTotal: 2691 },
  studio:  { name: 'Studio',  annualTotal: 4491 },
  motion:  { name: 'Motion',  annualTotal: 8991 },
}
const MONTHLY = { essence: 149, pro: 299, studio: 499, motion: 999 }

// Cartão fictício de aprovação usado nos exemplos do Asaas; o sandbox aceita
// qualquer número válido com validade futura.
const TEST_CARD = {
  holderName:  'TESTE SPACENODE',
  number:      '5162306219378829',
  expiryMonth: '12',
  expiryYear:  String(new Date().getFullYear() + 3),
  ccv:         '318',
}

function loadKey() {
  if (process.env.ASAAS_SANDBOX_API_KEY) return process.env.ASAAS_SANDBOX_API_KEY
  let text = ''
  try { text = readFileSync(path.join(ROOT, '.env.local'), 'utf8') } catch { /* sem arquivo */ }
  const line = text.split(/\r?\n/).find(l => l.startsWith('ASAAS_SANDBOX_API_KEY='))
  return line ? line.slice('ASAAS_SANDBOX_API_KEY='.length).trim().replace(/^["']|["']$/g, '') : ''
}

const KEY = loadKey()

function requireKey() {
  if (!KEY) {
    console.error('Falta ASAAS_SANDBOX_API_KEY no .env.local (chave do sandbox.asaas.com → Integrações).')
    process.exit(1)
  }
  if (KEY.includes('_prod_')) {
    console.error('Recusado: a chave parece ser de PRODUÇÃO. Este script só roda no sandbox.')
    process.exit(1)
  }
}

async function api(method, route, body) {
  const res = await fetch(BASE + route, {
    method,
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'spacenode-sandbox-proto', access_token: KEY },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let data
  try { data = JSON.parse(text) } catch { data = text }
  if (!res.ok) {
    console.error(`HTTP ${res.status} em ${method} ${route}:`, JSON.stringify(data, null, 2))
    process.exit(1)
  }
  return data
}

/** CPF válido gerado (só para o sandbox). */
function fakeCpf() {
  const d = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10))
  const dv = (arr) => {
    const s = arr.reduce((acc, n, i) => acc + n * (arr.length + 1 - i), 0)
    const r = (s * 10) % 11
    return r === 10 ? 0 : r
  }
  d.push(dv(d)); d.push(dv(d))
  return d.join('')
}

function args() {
  const [, , cmd, ...rest] = process.argv
  const flags = {}; const pos = []
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].startsWith('--')) {
      const k = rest[i].slice(2)
      const v = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true
      flags[k] = v
    } else pos.push(rest[i])
  }
  return { cmd, flags, pos }
}

function plan(flags) {
  const id = String(flags.plan ?? 'pro')
  const p = PLANS[id]
  if (!p) { console.error(`Plano desconhecido: ${id} (essence, pro, studio, motion)`); process.exit(1) }
  return { id, ...p }
}

const brl = v => `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
const today = () => new Date().toISOString().slice(0, 10)

async function createCustomer() {
  return api('POST', '/customers', {
    name: 'Cliente Teste SpaceNode',
    cpfCnpj: fakeCpf(),
    email: 'sandbox-teste@example.com',
    externalReference: 'sandbox-proto',
  })
}

async function printInstallment(id) {
  const inst = await api('GET', `/installments/${id}`)
  console.log(`\nParcelamento ${inst.id}: ${inst.installmentCount}x de ${brl(inst.paymentValue)} (total ${brl(inst.value)})`)
  const list = await api('GET', `/installments/${id}/payments?limit=50`)
  const rows = (list.data ?? []).sort((a, b) => a.installmentNumber - b.installmentNumber)
  console.log('nº  status                     vencimento   crédito estimado   valor         líquido')
  for (const p of rows) {
    console.log(
      `${String(p.installmentNumber).padEnd(3)} ${String(p.status).padEnd(26)} ${String(p.dueDate).padEnd(12)} ` +
      `${String(p.estimatedCreditDate ?? p.creditDate ?? '-').padEnd(18)} ${brl(p.value).padEnd(13)} ${brl(p.netValue ?? 0)}`
    )
  }
  const gross = rows.reduce((s, p) => s + p.value, 0)
  const net = rows.reduce((s, p) => s + (p.netValue ?? 0), 0)
  if (rows.length) console.log(`Taxa total: ${brl(gross - net)} (${((gross - net) / gross * 100).toFixed(2)}% do bruto)`)
  return { inst, rows }
}

const { cmd, flags, pos } = args()

switch (cmd) {
  case 'ping': {
    requireKey()
    const r = await api('GET', '/customers?limit=1')
    console.log(`Sandbox OK (${r.totalCount ?? 0} clientes na conta de teste).`)
    break
  }

  case 'checkout': {
    requireKey()
    const p = plan(flags)
    const max = Number(flags.max ?? 12)
    // Ícone mínimo (PNG 1×1): o campo é obrigatório no checkout.
    const icon = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
    const body = {
      billingTypes: ['CREDIT_CARD'],
      // O Asaas exige DETACHED (à vista) junto com INSTALLMENT.
      chargeTypes:  ['DETACHED', 'INSTALLMENT'],
      installment:  { maxInstallmentCount: max },
      minutesToExpire: 60,
      externalReference: `sandbox:${p.id}:annual`,
      callback: {
        successUrl: 'https://spacenode.app/app/billing?asaas=ok',
        cancelUrl:  'https://spacenode.app/app/billing?asaas=cancel',
      },
      items: [{ name: `SpaceNode ${p.name} anual`, description: 'Plano anual', quantity: 1, value: p.annualTotal, imageBase64: icon }],
    }
    if (!flags['sem-cliente']) body.customer = (await createCustomer()).id
    const c = await api('POST', '/checkouts', body)
    console.log(`Checkout ${c.id} (${c.status})`)
    console.log(`Abra e pague com o cartão de teste ${TEST_CARD.number}, validade ${TEST_CARD.expiryMonth}/${TEST_CARD.expiryYear}, CVV ${TEST_CARD.ccv}:`)
    console.log(c.link)
    console.log(flags['sem-cliente']
      ? '(sem cliente: veja se a página pede CPF/CNPJ sozinha)'
      : '(com cliente criado pela API)')
    break
  }

  case 'parcelar': {
    requireKey()
    const p = plan(flags)
    const n = Number(flags.parcelas ?? 12)
    const customer = await createCustomer()
    const inst = await api('POST', '/installments', {
      customer: customer.id,
      billingType: 'CREDIT_CARD',
      installmentCount: n,
      totalValue: p.annualTotal,
      dueDate: today(),
      description: `SpaceNode ${p.name} anual (sandbox)`,
      externalReference: `sandbox:${p.id}:annual`,
      creditCard: TEST_CARD,
      creditCardHolderInfo: {
        name: 'Cliente Teste SpaceNode',
        email: 'sandbox-teste@example.com',
        cpfCnpj: customer.cpfCnpj,
        postalCode: '90560001',
        addressNumber: '2144',
        phone: '51999999999',
      },
      remoteIp: '177.10.10.10',
    })
    await printInstallment(inst.id ?? inst.installment)
    break
  }

  case 'ver': {
    requireKey()
    if (!pos[0]) { console.error('Informe o id do parcelamento.'); process.exit(1) }
    await printInstallment(pos[0])
    break
  }

  case 'estornar': {
    requireKey()
    if (!pos[0]) { console.error('Informe o id do parcelamento.'); process.exit(1) }
    const body = pos[1] ? { value: Number(pos[1]) } : {}
    const r = await api('POST', `/installments/${pos[0]}/refund`, body)
    console.log('Estorno pedido:', JSON.stringify(r.refunds ?? r, null, 2))
    await printInstallment(pos[0])
    break
  }

  case 'webhook-criar': {
    // node scripts/asaas-sandbox.mjs webhook-criar <url> <arquivo-com-o-token>
    requireKey()
    const [url, tokenFile] = pos
    if (!url || !tokenFile) { console.error('Uso: webhook-criar <url> <arquivo-com-o-token>'); process.exit(1) }
    const authToken = readFileSync(tokenFile, 'utf8').trim()
    const w = await api('POST', '/webhooks', {
      name: 'SpaceNode sandbox (protótipo)',
      url,
      email: 'contato@spacenode.app',
      enabled: true,
      interrupted: false,
      apiVersion: 3,
      authToken,
      sendType: 'SEQUENTIALLY',
      events: [
        'PAYMENT_CREATED', 'PAYMENT_AUTHORIZED', 'PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED',
        'PAYMENT_CREDIT_CARD_CAPTURE_REFUSED', 'PAYMENT_AWAITING_RISK_ANALYSIS',
        'PAYMENT_APPROVED_BY_RISK_ANALYSIS', 'PAYMENT_REPROVED_BY_RISK_ANALYSIS',
        'PAYMENT_UPDATED', 'PAYMENT_OVERDUE', 'PAYMENT_DELETED', 'PAYMENT_RESTORED',
        'PAYMENT_REFUNDED', 'PAYMENT_PARTIALLY_REFUNDED', 'PAYMENT_REFUND_IN_PROGRESS',
        'PAYMENT_REFUND_DENIED', 'PAYMENT_CHARGEBACK_REQUESTED', 'PAYMENT_CHARGEBACK_DISPUTE',
        'PAYMENT_AWAITING_CHARGEBACK_REVERSAL',
        'CHECKOUT_CREATED', 'CHECKOUT_PAID', 'CHECKOUT_CANCELED', 'CHECKOUT_EXPIRED',
      ],
    })
    console.log(`Webhook ${w.id} criado → ${w.url} (enabled=${w.enabled})`)
    break
  }

  case 'chargeback': {
    // Só existe no sandbox: simula o pedido de chargeback de uma parcela.
    requireKey()
    if (!pos[0]) { console.error('Informe o id da cobrança (pay_...).'); process.exit(1) }
    const r = await api('POST', `/sandbox/payment/${pos[0]}/chargeback`)
    console.log('Chargeback simulado:', JSON.stringify(r, null, 2))
    break
  }

  case 'taxas': {
    // Tabela de taxas da conta (a do sandbox; a de produção fica na conta real).
    requireKey()
    console.log(JSON.stringify(await api('GET', '/myAccount/fees'), null, 2))
    break
  }

  case 'assinar': {
    // node scripts/asaas-sandbox.mjs assinar [--plan pro] [--ciclo MONTHLY|YEARLY]
    //   [--forma CREDIT_CARD|PIX|UNDEFINED] [--recusar] [--desconto 50]
    // Cria uma assinatura direto pela API, como a SpaceNode faria sem o checkout
    // hospedado. --recusar usa o cartão de recusa documentado do sandbox.
    requireKey()
    const p = plan(flags)
    const cycle = String(flags.ciclo ?? 'MONTHLY')
    const forma = String(flags.forma ?? 'CREDIT_CARD')
    const value = cycle === 'YEARLY' ? p.annualTotal : MONTHLY[p.id]
    const customer = await createCustomer()
    const body = {
      customer: customer.id,
      billingType: forma,
      cycle,
      value,
      nextDueDate: today(),
      description: `SpaceNode ${p.name} ${cycle === 'YEARLY' ? 'anual' : 'mensal'} (sandbox)`,
      externalReference: `sandbox:${p.id}:${cycle}`,
    }
    if (flags.desconto) body.discount = { value: Number(flags.desconto), type: 'PERCENTAGE', dueDateLimitDays: 0 }
    if (forma === 'PIX' || forma === 'UNDEFINED') body.pixAutomaticAuthorizationMode = String(flags.pixauto ?? 'OPTIONAL')
    if (forma === 'CREDIT_CARD') {
      body.creditCard = flags.recusar ? { ...TEST_CARD, number: '5184019740373151' } : TEST_CARD
      body.creditCardHolderInfo = {
        name: 'Cliente Teste SpaceNode', email: 'sandbox-teste@example.com', cpfCnpj: customer.cpfCnpj,
        postalCode: '90560001', addressNumber: '2144', phone: '51999999999',
      }
      body.remoteIp = '177.10.10.10'
    }
    const sub = await api('POST', '/subscriptions', body)
    console.log(JSON.stringify(sub, null, 2))
    const pays = await api('GET', `/subscriptions/${sub.id}/payments?limit=20`)
    for (const pay of pays.data ?? []) {
      console.log(`${pay.id}  ${pay.status}  vence ${pay.dueDate}  ${brl(pay.value)}  líquido ${brl(pay.netValue ?? 0)}  ` +
        `desconto ${JSON.stringify(pay.discount ?? null)}  token ${pay.creditCard?.creditCardToken ? 'sim' : 'não'}`)
    }
    break
  }

  case 'raw': {
    // node scripts/asaas-sandbox.mjs raw GET /subscriptions/sub_x/payments
    // node scripts/asaas-sandbox.mjs raw POST /checkouts '{"...": "..."}'
    requireKey()
    const [method, route, json] = pos
    if (!method || !route) { console.error('Uso: raw <METHOD> <rota> [json]'); process.exit(1) }
    console.log(JSON.stringify(await api(method.toUpperCase(), route, json ? JSON.parse(json) : undefined), null, 2))
    break
  }

  case 'webhooks': {
    requireKey()
    const list = await api('GET', '/webhooks')
    for (const w of list.data ?? []) console.log(`${w.id}  ${w.enabled ? 'ativo' : 'inativo'}  ${w.interrupted ? 'PAUSADO' : ''}  ${w.url}`)
    break
  }

  case 'webhook-apagar': {
    requireKey()
    if (!pos[0]) { console.error('Informe o id do webhook.'); process.exit(1) }
    await api('DELETE', `/webhooks/${pos[0]}`)
    console.log(`Webhook ${pos[0]} apagado.`)
    break
  }

  default:
    console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 21).join('\n'))
}
