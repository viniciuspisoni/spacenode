// Camada 2: geração via fal.ai, mesmo transporte para todos os candidatos —
// a comparação fica entre MODELOS, não entre rotas. Em produção o Seedream
// sai pela ModelArk (mais barata); o custo direto entra no relatório à parte.
//
// SERVER-ONLY e PAGO. Só é chamado pelo runner com BENCH3=1.

import { fal } from '@fal-ai/client'
import { buildFidelityPrompt, type BriefingArquitetonico, type GenerateOptions } from '@/lib/prompts'
import type { GeneratorSpec } from './config'

let configured = false
function falReady(): void {
  if (configured) return
  if (!process.env.FAL_KEY) throw new Error('falta FAL_KEY no .env.local')
  fal.config({ credentials: process.env.FAL_KEY })
  configured = true
}

const uploads = new Map<string, string>()

/** Sobe o print uma vez por execução e reaproveita a URL entre motores. */
export async function uploadInput(caseName: string, buf: Buffer, mime: string): Promise<string> {
  const hit = uploads.get(caseName)
  if (hit) return hit
  falReady()
  const url = await fal.storage.upload(new File([new Uint8Array(buf)], `${caseName}.${mime === 'image/png' ? 'png' : 'jpg'}`, { type: mime }))
  uploads.set(caseName, url)
  return url
}

// Variantes de prompt testadas no bench (BENCH3_PROMPT_VARIANT). A v2 (30/11)
// ataca os dois defeitos mais citados pelo dono no apto: arestas do SketchUp
// que sobrevivem ("linhas marcadas, cara de desenho") e luz natural demais.
export const PROMPT_VARIANTS: Record<string, string> = {
  v2: `RENDERING STYLE — NO LINE ART: the input is a SketchUp screenshot with black edge lines drawn on every edge and contour. Those lines are a viewport artifact, NOT part of the design. Remove every drawn outline and edge stroke: edges must read only through real light, shading and change of material, as in a photograph. No cartoon, illustration or line-drawing look; plants, fabrics, curtains, tiles and joinery must have no contour lines.
LIGHT: soft, balanced daylight coming only from the windows that exist in the original. No sun beams, light shafts or strong sunlight patches. Artificial fixtures only where they exist in the original, never light inside appliances or objects. Bright, airy exposure: white surfaces read white, nothing gloomy.
Do not add, remove or replace any object, plant or decoration.`,
}

export function benchPrompt(gen: GeneratorSpec, projectType: 'interior' | 'exterior', briefing?: BriefingArquitetonico, correction?: string, variant?: string): string {
  // Mesmo ponto de partida do bench de produção (tests/fidelity/bench.test.ts):
  // Máxima, tudo em "preservar", sem âncora.
  const options: GenerateOptions = {
    projectType,
    segment: 'Residencial',
    environment: '',
    lighting: 'Preservar Original',
    background: 'Preservar Original',
    sceneElements: [],
    geometryLock: 85,
    fidelityMode: 'strict',
    fidelityLevel: 'maximum',
  }
  let base = buildFidelityPrompt(options, 'maximum', briefing, { engine: gen.promptProfile })
  if (variant) {
    const extra = PROMPT_VARIANTS[variant]
    if (!extra) throw new Error(`BENCH3_PROMPT_VARIANT desconhecida: ${variant}`)
    base = `${base}\n\n${extra}`
  }
  return correction ? `${base}\n\nCORRECTION FROM QUALITY REVIEW (fix these, change nothing else): ${correction}` : base
}

export interface GenResult { ok: boolean; png: Buffer | null; width: number | null; height: number | null; ms: number; requestId: string | null; error: string | null }

/** Bloco de amostras de material: a imagem N+1 é a amostra da superfície citada, e só dela. */
export function materialSamplesBlock(samples: Array<{ surface: string; where: string }>): string {
  if (!samples.length) return ''
  const lines = samples.map((s, i) => `image ${i + 2} is the real product sample for ${s.surface} (${s.where})`)
  return `MATERIAL SAMPLES (photographic evidence, not inspiration): ${lines.join('; ')}. Reproduce each sample EXACTLY on its named surface only: same colour, same pattern and texture, at a scale that fits the room. Samples never change geometry, camera, layout, furniture or any other material; everything not named here stays exactly as in image 1. Never paste a sample as a flat picture or decal.`
}

/**
 * Versão reforçada (30/11): o MAI Flash ignorou as amostras de piso porque o
 * prompt base de fidelidade máxima manda preservar os materiais "pixel a
 * pixel". Aqui a troca vem ANTES do prompt base, como exceção explícita a essa
 * regra, e é repetida no fim como checagem.
 */
export function materialSamplesStrong(samples: Array<{ surface: string; where: string }>): { head: string; tail: string } {
  const swaps = samples.map((s, i) => `Replace ${s.surface} (${s.where}) with the material shown in image ${i + 2}.`).join(' ')
  const checks = samples.map((s, i) => `${s.surface} shows the material of image ${i + 2}, not its original material`).join('; ')
  return {
    head: `PRIORITY — MATERIAL REPLACEMENT. This request changes specific materials and that change overrides any instruction below to preserve the original materials or textures. ${swaps} Apply each one across the whole visible area of that surface, with perspective and scale that fit the room, matching the sample's colours exactly. Do not apply the samples anywhere else.`,
    tail: `FINAL CHECK before you output: ${checks}. Everything else is unchanged from image 1.`,
  }
}

export async function generate(gen: GeneratorSpec, inputUrl: string, prompt: string, src: { width: number; height: number } | null, timeoutMs = 300_000, extraUrls: string[] = []): Promise<GenResult> {
  falReady()
  const started = Date.now()
  try {
    const result = await Promise.race([
      fal.subscribe(gen.falEndpoint, { input: { prompt, image_urls: [inputUrl, ...extraUrls], ...gen.params(src) } as never }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`timeout ${timeoutMs} ms`)), timeoutMs)),
    ])
    const data = result.data as { images?: Array<{ url: string; width?: number; height?: number }> }
    const img = data.images?.[0]
    if (!img?.url) throw new Error('resposta sem imagem')
    const res = await fetch(img.url)
    if (!res.ok) throw new Error(`download do output falhou: ${res.status}`)
    const raw = Buffer.from(await res.arrayBuffer())
    const sharp = (await import('sharp')).default
    const png = await sharp(raw).png().toBuffer()
    const meta = await sharp(png).metadata()
    return { ok: true, png, width: meta.width ?? null, height: meta.height ?? null, ms: Date.now() - started, requestId: result.requestId ?? null, error: null }
  } catch (err) {
    return { ok: false, png: null, width: null, height: null, ms: Date.now() - started, requestId: null, error: String((err as Error)?.message ?? err).slice(0, 300) }
  }
}
