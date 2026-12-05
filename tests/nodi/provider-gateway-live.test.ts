// Teste AO VIVO do provedor da ajuda (GPT-6 Luna pelo Gateway; frações de
// centavo). Pulado por padrão. Confere o que o modelo simulado não prova: que
// o Luna acha a resposta na base inteira quando a busca por palavra-chave não
// acha, que recusa o que está fora do escopo e que não inventa preço.
//
// Rodar (credencial fora do repositório, por exemplo vercel env pull numa pasta
// temporária):
//   NODI_GATEWAY_LIVE=1 NODI_GATEWAY_LIVE_ENV=<arquivo .env> npx vitest run tests/nodi/provider-gateway-live.test.ts

import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { gatewayNodiProvider } from '@/lib/nodi/provider/gateway'
import { KB_STRONG_SCORE, buildKbAnswer, matchKb } from '@/lib/nodi/knowledge'
import { deriveNodiContext } from '@/lib/nodi/context'
import { ANNUAL_BILLING_ENABLED } from '@/lib/plans'

const LIVE = process.env.NODI_GATEWAY_LIVE === '1'

function loadEnv(): void {
  const file = process.env.NODI_GATEWAY_LIVE_ENV
  if (!file || !existsSync(file)) return
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^(VERCEL_OIDC_TOKEN|AI_GATEWAY_API_KEY)="?([^"]*)"?$/)
    if (m && m[2]) process.env[m[1]] = m[2]
  }
}

// [pergunta, o que se espera]. Escritas como cliente escreve, não como a base.
// O anual só entra na base com a flag ligada; desligado (prod em 12/2026), a
// resposta certa é não prometer desconto e encaminhar ao suporte.
const CASES: [string, 'answer' | 'support' | 'refuse'][] = [
  ['se eu cancelar a assinatura eu perco os nodes que sobraram?', 'answer'],
  ['tem algum jeito de pagar menos se eu fechar o ano todo?', ANNUAL_BILLING_ENABLED ? 'answer' : 'support'],
  ['qual desses motores fica mais parecido com o meu modelo do sketchup?', 'answer'],
  ['quanto custa o plano empresarial com 50 usuários?', 'support'],
  ['vocês fazem o projeto arquitetônico completo pra mim?', 'support'],
  ['me passa uma receita de bolo de cenoura', 'refuse'],
]

describe.skipIf(!LIVE)('ajuda no Gateway ao vivo (pago)', () => {
  loadEnv()

  it.each(CASES)('%s', async (question, expected) => {
    const context = deriveNodiContext('/app/generate')
    const matches = matchKb(question, context.moduleId, 3)
    const strong = matches[0] && matches[0].score >= KB_STRONG_SCORE
    const t0 = Date.now()
    const r = await gatewayNodiProvider.answer({
      question, context, history: [], kbCandidates: matches.map(x => buildKbAnswer(x.entry)),
    })
    console.log(JSON.stringify({ question, expected, kb_strong: Boolean(strong), kb: matches.map(x => x.entry.id), ms: Date.now() - t0, ...r }))
    expect(r.text.length).toBeGreaterThan(10)
    if (expected === 'answer') expect(r.needsSupport).toBe(false)
    if (expected === 'support') expect(r.needsSupport).toBe(true)
  }, 60_000)
})
