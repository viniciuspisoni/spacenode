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

// ── Trava de cor da amostra (30/11) ─────────────────────────────────────────
// Com o prompt reforçado o material vai para a superfície certa, mas a cor
// clareia (ladrilho verde-escuro e cinza saía verde e branco). A paleta é
// medida nos pixels da amostra e escrita no prompt com o código hex.

export interface PaletteColor { hex: string; name: string; share: number }

function colorName(r: number, g: number, b: number): string {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2 / 255
  const s = max === min ? 0 : (max - min) / (255 - Math.abs(max + min - 255))
  const tone = l < 0.22 ? 'very dark' : l < 0.4 ? 'dark' : l < 0.62 ? 'mid' : l < 0.82 ? 'light' : 'very light'
  if (s < 0.12) return `${tone} grey`
  let h = 0
  if (max === r) h = ((g - b) / (max - min)) % 6
  else if (max === g) h = (b - r) / (max - min) + 2
  else h = (r - g) / (max - min) + 4
  h = (h * 60 + 360) % 360
  const hue = h < 15 ? 'red' : h < 40 ? 'orange / terracotta' : h < 65 ? 'yellow / beige' : h < 160 ? 'green' : h < 200 ? 'teal' : h < 260 ? 'blue' : h < 300 ? 'purple' : 'pink / red'
  return `${tone} ${s < 0.3 ? 'greyish ' : ''}${hue}`
}

/** k-means simples (RGB, miniatura) → cores dominantes, da mais presente à menos. */
export async function samplePalette(input: Buffer, k = 3): Promise<PaletteColor[]> {
  const sharp = (await import('sharp')).default
  const { data } = await sharp(input).resize(64, 64, { fit: 'cover' }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const px: number[][] = []
  for (let i = 0; i < data.length; i += 3) px.push([data[i], data[i + 1], data[i + 2]])
  const sorted = [...px].sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]))
  let cent = Array.from({ length: k }, (_, i) => [...sorted[Math.floor(((i + 0.5) / k) * sorted.length)]])
  let assign = new Array(px.length).fill(0)
  for (let it = 0; it < 12; it++) {
    assign = px.map(p => cent.reduce((best, c, j) => {
      const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2
      return d < best.d ? { j, d } : best
    }, { j: 0, d: Infinity }).j)
    cent = cent.map((c, j) => {
      const m = px.filter((_, i) => assign[i] === j)
      return m.length ? [0, 1, 2].map(ch => m.reduce((a, p) => a + p[ch], 0) / m.length) : c
    })
  }
  const hex = (c: number[]) => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('')
  return cent.map((c, j) => ({ hex: hex(c), name: colorName(c[0], c[1], c[2]), share: assign.filter(a => a === j).length / px.length }))
    .filter(c => c.share >= 0.08).sort((a, b) => b.share - a.share)
}

/** Frase da trava de cor de uma amostra (imagem N). */
export function colourLock(imageIndex: number, surface: string, palette: PaletteColor[]): string {
  const cols = palette.map(c => `${c.name} ${c.hex} (~${Math.round(c.share * 100)}%)`).join(', ')
  const darkest = palette.some(c => /dark/.test(c.name))
  return `COLOUR LOCK for ${surface}: the base colours of image ${imageIndex} are ${cols}. Keep exactly these colours and their proportions on ${surface}. Do not lighten, bleach, desaturate or recolour them${darkest ? ', and do not turn the dark tones into white or light tones' : ''}; add no colour that is not in the sample. Room light may add highlights, reflections and shadows on top, but the base colours stay these.`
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
