// Renderizar 3.0 — geração. Aberto atrás de RENDER3_ENABLED (lib/render3/access).
//
// Fluxo, na ordem:
//   1. portão (RENDER3_ENABLED + login) e validação — tudo antes de cobrar
//   2. débito do clique inteiro (consume_workspace_nodes, igual ao Renderizar)
//   3. uma opção por variante do motor, em paralelo no fal (hoje os quatro
//      motores têm 1 opção; o Rigel deixou de gerar base + v2 em 03/12)
//   4. por opção: correção de exposição (grátis) → bucket → linha em renders
//   5. estorno da parte de cada opção que falhou (todas falharam = estorno total)
//   6. funil (depois da resposta): generation_completed por opção entregue e
//      first_generation na primeira imagem da conta, iguais aos do clássico
//
// Sem juiz e sem retry por nota: no bench o juiz LLM não concordou com o
// rótulo humano (kappa ≤ 0) e a nota de câmera não separa bom de ruim. Não há
// "segunda chance" automática: o Rigel entrega uma imagem só (decisão do dono,
// 03/12, pelo custo) e quem não gostou clica em "Renderizar de novo".

import { debitRefusalMessage } from '@/lib/workspaces/debit-errors'
import { NextRequest, NextResponse, after } from 'next/server'
import { trackServerEvent } from '@/lib/analytics/server'
import { getRequestUser } from '@/lib/auth/request-user'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPayerId } from '@/lib/workspaces/context'
import { refundNodes } from '@/lib/billing/refund-nodes'
import sharp from 'sharp'
import { generateImage, uploadToStorage } from '@/lib/ai/image-provider'
import { observeApiCall } from '@/lib/costs/observe'
import { printHash } from '@/lib/render3/print-hash'
import { assertSafeFetchUrl, fetchStorageBuffer } from '@/lib/storage/fetch'
import { resolveFixtureLights } from '@/lib/ai/fixture-lights'
import { quasar35FlagOn, canUseRender3 } from '@/lib/render3/access'
import { teamMaterialUrls } from '@/lib/equipe/server'
import { isMaterialUrl } from '@/lib/equipe/styles'
import {
  RENDER3_ENGINES, RENDER3_MAX_SAMPLES, RENDER3_SOURCE_AREA,
  isRender3EngineId, isRender3Quality, render3EstUsd, render3Nodes, render3Params, render3Shares,
  render3SupportsQuality,
} from '@/lib/render3/config'
import {
  buildRender3Prompt, isRender3Light, samplePalette,
  type PaletteColor, type Render3Variant,
} from '@/lib/render3/prompt'
import { matchExposure } from '@/lib/render3/exposure'
import { flatFinishes } from '@/lib/render3/finishes'
import { fitForStorage } from '@/lib/storage/fit-for-storage'

export const maxDuration = 300

const OPTION_TIMEOUT_MS = 150_000
/** 4K demora mais no gerador (16 MP no Nano Banana); cabe no maxDuration de 300 s. */
const OPTION_TIMEOUT_4K_MS = 210_000
const BUCKET_PATH = '/space-mestres/'

const text = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''

/** URL pública do bucket do SpaceNode, deste usuário, dentro de `dir`. */
function ownedUrl(url: unknown, userId: string, dir: string): url is string {
  if (typeof url !== 'string') return false
  try { assertSafeFetchUrl(url) } catch { return false }
  return url.includes(`${BUCKET_PATH}${userId}/${dir}/`)
}

/** Material de um estilo da equipe (Equipe 3.0): a foto é de quem montou o
 *  estilo, então não passa no ownedUrl de quem está gerando. */
function teamMaterial(url: unknown, teamUrls: ReadonlySet<string>): url is string {
  if (!isMaterialUrl(url) || !teamUrls.has(url)) return false
  try { assertSafeFetchUrl(url) } catch { return false }
  return true
}

interface OptionResult {
  variant: Render3Variant
  ok: boolean
  url: string | null
  renderId: string | null
  error: string | null
  ms: number
  gamma: number | null
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([p, new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error(`timeout ${ms} ms`)), ms) })])
  } finally { if (t) clearTimeout(t) }
}

export async function POST(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  const admin = createAdminClient()
  if (!(await canUseRender3(admin, user))) return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })
  if (!process.env.FAL_KEY) return NextResponse.json({ error: 'Gerador indisponível.' }, { status: 503 })

  // ── Validação (antes de qualquer débito) ──────────────────────────────────
  let body: Record<string, unknown>
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Corpo inválido' }, { status: 400 }) }

  const engineId = body.engine
  // O Quasar 3.0 segue aceito com a chave ligada (tela já aberta, Nodi).
  if (!isRender3EngineId(engineId) || (engineId === 'quasar35' && !quasar35FlagOn())) {
    return NextResponse.json({ error: 'Motor inválido' }, { status: 400 })
  }
  const quality = body.quality ?? '2k'
  if (!isRender3Quality(quality) || !render3SupportsQuality(engineId, quality)) {
    return NextResponse.json({ error: 'Esta qualidade não está disponível neste motor.' }, { status: 400 })
  }
  const light = body.light ?? 'original'
  if (!isRender3Light(light)) return NextResponse.json({ error: 'Luz inválida' }, { status: 400 })
  const fixtures = resolveFixtureLights(body.fixtures)
  const projectType = body.projectType === 'exterior' ? 'exterior' : 'interior'
  const sceneText = text(body.sceneText, 500)

  const inputUrl = body.inputUrl
  if (!ownedUrl(inputUrl, user.id, RENDER3_SOURCE_AREA)) {
    return NextResponse.json({ error: 'Envie a imagem de novo.' }, { status: 400 })
  }

  const rawSamples = Array.isArray(body.samples) ? body.samples : []
  if (rawSamples.length > RENDER3_MAX_SAMPLES) {
    return NextResponse.json({ error: `No máximo ${RENDER3_MAX_SAMPLES} amostras.` }, { status: 400 })
  }
  const sampleSpecs: Array<{ url: string; surface: string; where: string }> = []
  // A lista de materiais da equipe só é lida se alguma amostra não for da pessoa.
  let teamUrls: Set<string> | null = null
  for (const raw of rawSamples) {
    const s = (raw ?? {}) as Record<string, unknown>
    const surface = text(s.surface, 60)
    let allowed = ownedUrl(s.url, user.id, 'render/material')
    if (!allowed && isMaterialUrl(s.url)) {
      teamUrls ??= await teamMaterialUrls(admin, user.id)
      allowed = teamMaterial(s.url, teamUrls)
    }
    if (!surface || !allowed) {
      return NextResponse.json({ error: 'Amostra inválida. Envie a amostra de novo.' }, { status: 400 })
    }
    sampleSpecs.push({ url: s.url as string, surface, where: text(s.where, 160) })
  }

  // Print + paletas das amostras: baixados antes do débito (falha = 400 barato).
  let original: Buffer
  let palettes: PaletteColor[][]
  try {
    original = await fetchStorageBuffer(inputUrl)
    palettes = await Promise.all(sampleSpecs.map(async s => samplePalette(await fetchStorageBuffer(s.url))))
  } catch (err) {
    console.warn('[render3] download do print/amostra falhou:', String((err as Error)?.message ?? err).slice(0, 200))
    return NextResponse.json({ error: 'Não foi possível ler a imagem ou a amostra. Envie de novo.' }, { status: 400 })
  }

  const spec = RENDER3_ENGINES[engineId]
  const nodes = render3Nodes(engineId, quality)
  const shares = render3Shares(engineId, quality)
  const variants = spec.variants
  const estUsd = render3EstUsd(engineId, quality)
  const timeoutMs = quality === '4k' ? OPTION_TIMEOUT_4K_MS : OPTION_TIMEOUT_MS
  // 4K sem preset (Seedream 5.5): largura x altura pela proporção do print.
  let params = spec.params
  try {
    const needsSize = quality === '4k' && Boolean(spec.uhd?.maxPixels)
    const meta = needsSize ? await sharp(original).metadata() : null
    params = render3Params(engineId, quality, meta?.width && meta?.height ? { width: meta.width, height: meta.height } : undefined)
  } catch (err) {
    console.warn('[render3] tamanho do print ilegível:', String((err as Error)?.message ?? err).slice(0, 200))
    return NextResponse.json({ error: 'Não foi possível ler a imagem. Envie de novo.' }, { status: 400 })
  }

  // ── Débito ────────────────────────────────────────────────────────────────
  const { error: debitError } = await admin.rpc('consume_workspace_nodes', { user_id_input: user.id, amount: nodes })
  if (debitError) {
    if (debitError.code === 'P0001') {
      return NextResponse.json({ error: debitRefusalMessage(debitError, `Nodes insuficientes. Necessários: ${nodes}.`) }, { status: 402 })
    }
    console.error('[render3] débito falhou:', debitError)
    return NextResponse.json({ error: 'Erro ao processar saldo.' }, { status: 500 })
  }

  const samplesForPrompt = sampleSpecs.map((s, i) => ({ surface: s.surface, where: s.where || undefined, palette: palettes[i] }))
  const imageUrls = [inputUrl, ...sampleSpecs.map(s => s.url)]
  // Mesmo print em envios diferentes = mesmo hash: mede tentativas por print.
  const sourcePrintHash = await printHash(original)
  // Falha aqui não derruba a geração: o prompt segue sem a trava.
  const finishes = spec.locksDarkFinishes
    ? await flatFinishes(original).catch(err => {
        console.warn('[render3] cores do print ilegíveis:', String((err as Error)?.message ?? err).slice(0, 200))
        return []
      })
    : []

  const runOption = async (variant: Render3Variant, share: number): Promise<OptionResult> => {
    const started = Date.now()
    const prompt = buildRender3Prompt({ projectType, light, fixtures, variant, samples: samplesForPrompt, sceneText, finishes, profile: spec.promptProfile })
    try {
      // Antares vai direto na ModelArk; Altair, Quasar 3.5 e Vega 3.0, direto no Google (Vertex),
      // com o fal de reserva; o Rigel e o Sirius (MAI) seguem no fal. Quem decide é
      // o image-provider pelo endpoint, com as mesmas envs dos clássicos
      // (SEEDREAM_ROUTE=ark, IMAGE_PROVIDER_PRIMARY=gcp).
      const result = await withTimeout(
        generateImage({
          falEndpoint: spec.falEndpoint,
          falInput: { prompt, image_urls: imageUrls, ...params },
          timeoutMs,
          context: `render3/${engineId}/${quality}`,
          deliver: { kind: 'dataUrl' },
          observe: observeApiCall,
        }),
        timeoutMs + 5_000,
      )
      const img = result.images[0]
      if (!img?.url) throw new Error('resposta sem imagem')
      const res = await fetch(img.url)
      if (!res.ok) throw new Error(`download do resultado falhou: ${res.status}`)
      const fixed = await matchExposure(Buffer.from(await res.arrayBuffer()), original)
      // 4K em PNG passa dos 15 MB do bucket: vira JPEG de alta qualidade.
      const file = await fitForStorage(fixed.png)
      const url = await uploadToStorage(file.buffer, file.mime, user.id, 'renders')
      const ms = Date.now() - started

      // Histórico. Sem a migration 20261130120000 o CHECK de engine recusa a
      // linha: a imagem já é do usuário e é entregue mesmo assim.
      const { data: row, error: insertError } = await admin.from('renders').insert({
        user_id: user.id,
        input_url: inputUrl,
        output_url: url,
        prompt,
        ambient: projectType,
        style: projectType,
        lighting: light,
        engine: spec.dbEngine,
        resolution: quality,
        nodes_charged: share,
        fal_request_id: result.requestId ?? null,
        status: 'completed',
        completed_at: new Date().toISOString(),
        duration_ms: ms,
        config_snapshot: {
          render3: true, engine3: engineId, variant, quality, light, fixtures, projectType,
          sceneText: sceneText || null,
          printHash: sourcePrintHash,
          ...(finishes.length ? { darkFinishes: finishes.map(f => f.hex) } : {}),
          samples: sampleSpecs.map((s, i) => ({ surface: s.surface, url: s.url, palette: palettes[i].map(c => c.hex) })),
        },
        generation_log: {
          render3: { endpoint: spec.falEndpoint, provider: result.provider, providerModel: result.providerModel, fallbackUsed: result.fallbackUsed, variant, quality, estUsd, outputMime: file.mime, exposureGamma: fixed.gamma, medianBefore: fixed.before, medianAfter: fixed.after },
        },
      }).select('id').single()
      if (insertError) console.error('[render3] insert em renders falhou (imagem entregue sem Histórico):', insertError.code, insertError.message)

      return { variant, ok: true, url, renderId: row?.id ?? null, error: null, ms, gamma: fixed.gamma }
    } catch (err) {
      const message = String((err as Error)?.message ?? err).slice(0, 300)
      console.error(`[render3] opção ${variant} falhou:`, message)
      return { variant, ok: false, url: null, renderId: null, error: message, ms: Date.now() - started, gamma: null }
    }
  }

  // Primeira imagem da conta? Lido antes das linhas novas entrarem em renders,
  // com o mesmo critério do Renderizar clássico (render de interior/exterior).
  const { data: previousRender } = await admin.from('renders')
    .select('id').eq('user_id', user.id).eq('status', 'completed')
    .in('style', ['interior', 'exterior']).limit(1).maybeSingle()

  const results = await Promise.all(variants.map((v, i) => runOption(v, shares[i])))

  // Funil de ativação: sem isto, quem gera só no 3.0 não aparece como ativado
  // nos painéis que leem eventos. Mesmas chaves de idempotência do clássico.
  if (results.some(r => r.ok)) {
    const firstRender = !previousRender
    after(async () => {
      for (const [i, r] of results.entries()) {
        if (!r.ok) continue
        await trackServerEvent(admin, {
          event: 'generation_completed', userId: user.id, req, feature: 'renderizar',
          dedupeKey: r.renderId ? `render:${r.renderId}` : null,
          props: { engine: engineId, resolution: quality, first_render: firstRender, nodes: shares[i], version: '3.0' },
        })
      }
      if (firstRender) await trackServerEvent(admin, {
        event: 'first_generation', userId: user.id, req, feature: 'renderizar',
        dedupeKey: `first-render:${user.id}`,
      })
    })
  }

  // ── Estorno da parte de quem falhou ────────────────────────────────────────
  const refund = results.reduce((sum, r, i) => sum + (r.ok ? 0 : shares[i]), 0)
  if (refund > 0) await refundNodes(admin, user.id, refund, { module: 'render3', jobTable: 'renders' })

  const payerId = (await getPayerId(admin, user.id)) ?? user.id
  const { data: balance } = await admin.from('user_node_balance').select('total_balance').eq('user_id', payerId).single()

  const outputs = results.filter(r => r.ok).map(r => ({ url: r.url!, renderId: r.renderId, variant: r.variant }))
  if (!outputs.length) {
    return NextResponse.json({
      error: 'Não conseguimos gerar agora. Seus nodes foram devolvidos. Tente de novo.',
      refunded: refund, totalBalance: balance?.total_balance ?? null,
    }, { status: 502 })
  }
  return NextResponse.json({
    outputs,
    failed: results.length - outputs.length,
    nodesCharged: nodes - refund,
    refunded: refund,
    totalBalance: balance?.total_balance ?? null,
  })
}
