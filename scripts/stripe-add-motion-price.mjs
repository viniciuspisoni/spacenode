// ── Cria o Product/Price do Motion no Stripe (mensal + anual) ───────────────
//
// Mesmo molde do scripts/stripe-add-essence-price.mjs: ADITIVO e
// não-destrutivo. Cria só o Product e os dois Prices do Motion, reutilizando
// o que já existir (por lookup_key). NÃO mexe no webhook, não reescreve
// outros envs, não faz redeploy.
//
// Motion (dono, 09/12/2026): R$ 999/mês e R$ 8.991/ano (25% sobre doze
// mensalidades), 8.000 nodes/mês. Os valores têm de bater com lib/plans.ts:
// o checkout recusa Price com valor, moeda ou periodicidade diferente.
//
// USO:
//   node scripts/stripe-add-motion-price.mjs
//   → usa STRIPE_SECRET_KEY do ambiente (.env.local em dev). Roda no MESMO
//     modo (teste ou live) da chave usada. Em live, cria preço de verdade:
//     só rodar com o OK do dono.
//
// Depois de rodar, adicione os Price IDs impressos como
// STRIPE_PRICE_ID_MOTION_MONTHLY_V202610 / _ANNUAL_V202610 no ambiente
// correspondente (.env.local para teste; Vercel → Production para live).
// O Motion nasce na tabela 202610 (lib/plans.ts, PRICING_VERSION), então
// só existe o nome com sufixo.

import { createRequire } from 'module'
import { readFileSync, existsSync, appendFileSync } from 'fs'

const require = createRequire(import.meta.url)
const Stripe = require('stripe')

// Carrega .env.local manualmente (sem depender de dotenv estar instalado).
if (!process.env.STRIPE_SECRET_KEY && existsSync('.env.local')) {
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim()
  }
}

const KEY = process.env.STRIPE_SECRET_KEY
if (!KEY) {
  console.error('✗ STRIPE_SECRET_KEY não encontrada no ambiente nem em .env.local.')
  process.exit(1)
}
const MODE = KEY.startsWith('sk_live_') ? 'LIVE' : KEY.startsWith('sk_test_') ? 'TESTE' : 'desconhecido'
console.log(`→ usando chave em modo ${MODE}`)

const stripe = new Stripe(KEY)

const PRICING_VERSION = '202610'
const PLAN = { id: 'motion', name: 'SPACENODE Motion', nodes: 8000, monthly: 99900, annual: 899100 }

const lookupKeyOf = cycle => `${PLAN.id}_${cycle}_v${PRICING_VERSION}`
const existing = new Map()
const page = await stripe.prices.list({ lookup_keys: ['monthly', 'annual'].map(lookupKeyOf), active: true, limit: 100 })
for (const pr of page.data) existing.set(pr.lookup_key, pr)

function assertPriceMatches(found, lookupKey, amount, interval) {
  const foundInterval = found.recurring?.interval ?? null
  const foundCount = found.recurring?.interval_count ?? null
  if (found.unit_amount === amount && found.currency === 'brl' && foundInterval === interval && foundCount === 1) return
  console.error(
    `✗ ${lookupKey} já existe (${found.id}) mas DIVERGE do catálogo: ` +
    `${found.unit_amount} ${found.currency} ${foundInterval ?? 'avulso'}×${foundCount ?? '-'} ≠ ${amount} brl ${interval}×1.`
  )
  console.error('  Arquive o preço antigo no Dashboard e rode de novo.')
  process.exit(1)
}

async function findOrCreateProduct() {
  const hit = await stripe.products.search({
    query: `active:'true' AND metadata['plan_id']:'${PLAN.id}'`,
    limit: 1,
  })
  if (hit.data.length > 0) return hit.data[0].id
  const product = await stripe.products.create({
    name: PLAN.name,
    description: `Plano Motion — ${PLAN.nodes.toLocaleString('pt-BR')} nodes/mês`,
    metadata: { plan_id: PLAN.id, nodes: String(PLAN.nodes), catalog: 'v2.2' },
  })
  return product.id
}

const envs = {}
let productId = null
for (const cycle of ['monthly', 'annual']) {
  const lookupKey = lookupKeyOf(cycle)
  const envName   = `STRIPE_PRICE_ID_${PLAN.id.toUpperCase()}_${cycle.toUpperCase()}_V${PRICING_VERSION}`
  const amount    = cycle === 'monthly' ? PLAN.monthly : PLAN.annual
  const interval  = cycle === 'monthly' ? 'month' : 'year'
  const found     = existing.get(lookupKey)
  if (found) {
    assertPriceMatches(found, lookupKey, amount, interval)
    envs[envName] = found.id
    productId ??= typeof found.product === 'string' ? found.product : found.product.id
    console.log(`↻ ${lookupKey} já existe → ${found.id}`)
    continue
  }
  productId ??= await findOrCreateProduct()
  const price = await stripe.prices.create({
    product: productId,
    currency: 'brl',
    unit_amount: amount,
    recurring: { interval, interval_count: 1 },
    nickname: `Motion ${cycle === 'monthly' ? 'mensal' : 'anual'}`,
    lookup_key: lookupKey,
    transfer_lookup_key: true,
  })
  envs[envName] = price.id
  console.log(`✔ ${lookupKey} → ${price.id}`)
}

console.log('\nAdicione ao ambiente correspondente:')
for (const [k, v] of Object.entries(envs)) console.log(`${k}=${v}`)

if (MODE === 'TESTE' && existsSync('.env.local')) {
  const current = readFileSync('.env.local', 'utf8')
  const missing = Object.entries(envs).filter(([k]) => !current.includes(`${k}=`))
  if (missing.length > 0) {
    appendFileSync(
      '.env.local',
      '\n# Motion — gerado por scripts/stripe-add-motion-price.mjs\n' +
      missing.map(([k, v]) => `${k}=${v}`).join('\n') + '\n'
    )
    console.log('\n✔ .env.local atualizado com as env vars acima.')
  }
}
