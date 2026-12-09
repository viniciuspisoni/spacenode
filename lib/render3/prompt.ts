// Prompt do Renderizar 3.0 — tudo o que o bench (tests/bench3) validou com
// rótulo do dono em 27–30/11/2026:
//
//  • Base = prompt de fidelidade máxima com o perfil 'orion' (o mesmo que o
//    bench usou nos MAI), luz e cena saindo do painel enxuto do 3.0.
//  • Variante 'v2' = sem arestas do SketchUp + luz natural contida + nada de
//    objeto novo. No A/B cego passou em 8/10 contra 6/10 da base → é a
//    única opção do Rigel (desde 03/12) e do Altair.
//  • Amostra de material = troca no TOPO do prompt (exceção explícita à regra
//    de preservar materiais, senão o MAI Flash ignora o piso) + checagem no
//    fim + trava de cor com a paleta medida nos pixels da amostra (sem ela o
//    ladrilho verde-escuro saía verde e branco).
//
// Ficou de fora de propósito: trava de câmera no prompt (não estabilizou) e
// juiz LLM (kappa ≤ 0 contra o rótulo humano).

import { buildFidelityPrompt, PRESERVE, type GenerateOptions } from '@/lib/prompts'
import type { FixtureLights } from '@/lib/ai/fixture-lights'

export type Render3Light = 'original' | 'dia' | 'entardecer' | 'noite'
export type Render3Variant = 'base' | 'v2'
export type Render3ProjectType = 'interior' | 'exterior'

export const RENDER3_LIGHTS: readonly Render3Light[] = ['original', 'dia', 'entardecer', 'noite']

export function isRender3Light(v: unknown): v is Render3Light {
  return typeof v === 'string' && (RENDER3_LIGHTS as readonly string[]).includes(v)
}

const LIGHT_TEXT: Record<Exclude<Render3Light, 'original'>, Record<Render3ProjectType, string>> = {
  dia: {
    interior: 'bright natural daylight coming through the existing windows, clean neutral white balance, soft natural shadows',
    exterior: 'daytime, clear sky with sun and natural shadows, true-to-colour materials',
  },
  entardecer: {
    interior: 'late afternoon, warm low sunlight through the existing windows, long soft shadows',
    exterior: 'late afternoon golden hour, warm low sun, long soft shadows, sky with gentle warm gradient',
  },
  noite: {
    interior: 'nighttime: windows show a dark exterior, the room is lit by its existing artificial fixtures',
    exterior: 'blue-hour evening, deep blue sky, warm interior light visible through the existing openings',
  },
}

/** Valor de `lighting` para o buildFidelityPrompt (texto livre passa direto). */
export function lightingValue(light: Render3Light, projectType: Render3ProjectType): string {
  return light === 'original' ? PRESERVE : LIGHT_TEXT[light][projectType]
}

export const PROMPT_V2 = `RENDERING STYLE — NO LINE ART: the input is a SketchUp screenshot with black edge lines drawn on every edge and contour. Those lines are a viewport artifact, NOT part of the design. Remove every drawn outline and edge stroke: edges must read only through real light, shading and change of material, as in a photograph. No cartoon, illustration or line-drawing look; plants, fabrics, curtains, tiles and joinery must have no contour lines.
LIGHT: soft, balanced daylight coming only from the windows that exist in the original. No sun beams, light shafts or strong sunlight patches. Artificial fixtures only where they exist in the original, never light inside appliances or objects. Bright, airy exposure: white surfaces read white, nothing gloomy.
Do not add, remove or replace any object, plant or decoration.`

// A v2 acima foi escrita (e testada no bench) para interiores: luz "das
// janelas", cortinas, marcenaria. Num exterior ela puxava o render para cara
// de ambiente interno (1º teste logado, 30/11). Para exterior, mesmo combate
// às arestas e à luz exagerada, com vocabulário de fachada e céu.
export const PROMPT_V2_EXTERIOR = `RENDERING STYLE — NO LINE ART: the input is a SketchUp screenshot with black edge lines drawn on every edge and contour. Those lines are a viewport artifact, NOT part of the design. Remove every drawn outline and edge stroke: edges must read only through real light, shading and change of material, as in a photograph. No cartoon, illustration or line-drawing look; vegetation, facade cladding, frames, railings and paving must have no contour lines.
LIGHT: natural outdoor daylight consistent with the sky of the original. No dramatic sun beams, lens flares or light shafts. Artificial lights only where they exist in the original. Bright, true-to-colour exposure, nothing gloomy. This is an exterior view: keep the sky, the surroundings and the outside camera position.
Do not add, remove or replace any building element, plant, vehicle or decoration.`

/**
 * A linha LIGHT: da v2 sai quando a pessoa escolheu a luz:
 *  • luz que não é a original nem dia: a v2 não pode impor "luz do dia";
 *  • luminárias Acesas/Apagadas: "Artificial fixtures only where they exist"
 *    e "Bright, airy exposure" brigavam com o pedido — em produção o Rigel
 *    deixou de acender as luminárias em 2 de 6 pedidos de "Acesas" (09/12).
 */
function v2For(light: Render3Light, projectType: Render3ProjectType, fixtures: FixtureLights): string {
  const text = projectType === 'exterior' ? PROMPT_V2_EXTERIOR : PROMPT_V2
  const keepLightLine = (light === 'original' || light === 'dia') && fixtures !== 'on' && fixtures !== 'off'
  if (keepLightLine) return text
  return text.split('\n').filter(l => !l.startsWith('LIGHT:')).join('\n')
}

// ── Amostras de material ────────────────────────────────────────────────────

export interface MaterialSampleSpec { surface: string; where?: string }

/** Troca no topo (prioridade sobre "preservar materiais") + checagem no fim. */
export function materialSamplesStrong(samples: MaterialSampleSpec[]): { head: string; tail: string } {
  const where = (s: MaterialSampleSpec) => (s.where ? ` (${s.where})` : '')
  const swaps = samples.map((s, i) => `Replace ${s.surface}${where(s)} with the material shown in image ${i + 2}.`).join(' ')
  const checks = samples.map((s, i) => `${s.surface} shows the material of image ${i + 2}, not its original material`).join('; ')
  return {
    head: `PRIORITY — MATERIAL REPLACEMENT. This request changes specific materials and that change overrides any instruction below to preserve the original materials or textures. ${swaps} Apply each one across the whole visible area of that surface, with perspective and scale that fit the scene, matching the sample's colours exactly. Do not apply the samples anywhere else.`,
    tail: `FINAL CHECK before you output: ${checks}. Everything else is unchanged from image 1.`,
  }
}

export interface PaletteColor { hex: string; name: string; share: number }

export function colorName(r: number, g: number, b: number): string {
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

/** k-means simples (RGB, miniatura 64×64) → cores dominantes, da mais presente à menos. SERVER-ONLY. */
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
  return `COLOUR LOCK for ${surface}: the base colours of image ${imageIndex} are ${cols}. Keep exactly these colours and their proportions on ${surface}. Do not lighten, bleach, desaturate or recolour them${darkest ? ', and do not turn the dark tones into white or light tones' : ''}; add no colour that is not in the sample. Scene light may add highlights, reflections and shadows on top, but the base colours stay these.`
}

// ── Luminárias ──────────────────────────────────────────────────────────────
//
// O buildFidelityPrompt resume "acesas" em 4 palavras logo depois de "keep the
// reference time of day … and overall brightness", e o Nano Banana (Quasar
// 3.0) obedecia ao "keep brightness": luminárias apagadas mesmo com "Acesas"
// (Muda, 07/12). Igual às amostras: escolha explícita vai no TOPO, com
// prioridade sobre preservar a luz, e volta na checagem final.

export function fixtureLightsStrong(fixtures: FixtureLights): { head: string; tail: string } | null {
  if (fixtures === 'on') return {
    head: 'PRIORITY — ARTIFICIAL LIGHTS ON. Switch ON every artificial light fixture that exists in image 1 (ceiling lights, pendants, spots, sconces, lamps, LED strips): each one visibly emits light, with a glowing source and a soft pool of light on the nearby ceiling, walls and surfaces. This overrides any instruction below to keep the reference brightness or lighting unchanged; daylight from the windows stays as it is. Do not add, move or redesign any fixture, and never put light inside appliances, cabinets or objects.',
    tail: 'FINAL CHECK before you output: every existing light fixture is visibly switched on and glowing.',
  }
  if (fixtures === 'off') return {
    head: 'PRIORITY — ARTIFICIAL LIGHTS OFF. Every artificial light fixture in image 1 is switched off: no glowing bulbs, LED glow, halos or light pools from fixtures. The scene is lit only by natural and ambient light. Do not add, move or redesign any fixture.',
    tail: 'FINAL CHECK before you output: no light fixture is emitting light.',
  }
  return null
}

// ── Prompt completo ─────────────────────────────────────────────────────────

export interface Render3PromptInput {
  projectType: Render3ProjectType
  light: Render3Light
  fixtures: FixtureLights
  variant: Render3Variant
  /** Amostras na ordem de image_urls (imagem 2, 3, …), já com a paleta medida. */
  samples: Array<MaterialSampleSpec & { palette: PaletteColor[] }>
  /** "Acrescentar à cena" — texto livre opcional do usuário. */
  sceneText?: string
  /** Perfil de prompt do motor (o mesmo do bench). Padrão: orion (MAI). */
  profile?: 'orion' | 'quasar' | 'pulsar'
}

export function buildRender3Prompt(p: Render3PromptInput): string {
  const options: GenerateOptions = {
    projectType: p.projectType,
    segment: PRESERVE,
    environment: PRESERVE,
    lighting: lightingValue(p.light, p.projectType),
    fixtureLights: p.fixtures,
    background: PRESERVE,
    sceneElements: [],
    geometryLock: 85,
    fidelityMode: 'strict',
    fidelityLevel: 'maximum',
    refinementText: p.sceneText?.trim() || undefined,
  }
  let prompt = buildFidelityPrompt(options, 'maximum', undefined, { engine: p.profile ?? 'orion' })
  if (p.variant === 'v2') prompt = `${prompt}\n\n${v2For(p.light, p.projectType, p.fixtures)}`
  const lights = fixtureLightsStrong(p.fixtures)
  if (lights) prompt = `${lights.head}\n\n${prompt}\n\n${lights.tail}`
  if (!p.samples.length) return prompt

  const strong = materialSamplesStrong(p.samples)
  const locks = p.samples.map((s, i) => colourLock(i + 2, s.surface, s.palette)).filter((_, i) => p.samples[i].palette.length > 0)
  const head = [strong.head, ...locks].join(' ')
  const tail = `${strong.tail}${locks.length ? ' The sample colours are unchanged: not lighter, not whiter.' : ''}`
  return `${head}\n\n${prompt}\n\n${tail}`
}
