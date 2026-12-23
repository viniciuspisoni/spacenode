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

const AIRY_EXPOSURE = 'Bright, airy exposure: white surfaces read white, nothing gloomy.'
const TRUE_TO_COLOUR_EXPOSURE = 'Natural, true-to-colour exposure: every surface keeps the colour and value it has in image 1 (dark or coloured ceilings and walls stay dark or coloured, white surfaces stay white), nothing gloomy.'

/**
 * A v2 de interior sem o "Bright, airy": aquela frase puxava a cena inteira
 * para o claro e embranquecia forro escuro ou colorido. Em 16 prints de
 * interior avaliados às cegas (23/12/2026), o forro mudou de cor em 12 de 14
 * com a frase e em 7 de 14 sem ela; no lado a lado, 8 melhores, 6 iguais e 2
 * piores. Só vale para o que foi medido: luz do original, luminárias como no
 * print e sem amostra (ver v2For).
 */
export const PROMPT_V2_TRUE_COLOUR = PROMPT_V2.replace(AIRY_EXPOSURE, TRUE_TO_COLOUR_EXPOSURE)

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
 * Com a luz do original e sem amostra, o interior usa PROMPT_V2_TRUE_COLOUR.
 * Com amostra fica a v2 de sempre: "every surface keeps the colour" pode
 * brigar com a troca de material, e isso ainda não foi testado.
 */
function v2For(light: Render3Light, projectType: Render3ProjectType, fixtures: FixtureLights, hasSamples: boolean): string {
  const interior = light === 'original' && !hasSamples ? PROMPT_V2_TRUE_COLOUR : PROMPT_V2
  const text = projectType === 'exterior' ? PROMPT_V2_EXTERIOR : interior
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

function hsl(r: number, g: number, b: number): { l: number; s: number } {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2 / 255
  const s = max === min ? 0 : (max - min) / (255 - Math.abs(max + min - 255))
  return { l, s }
}

// Neutro muito claro é BRANCO, não "cinza muito claro". Até 09/12 toda
// amostra branca entrava na trava de cor como "very light grey #e6e6e6" (e um
// branco levemente quente, como "very light orange / terracotta", porque a
// saturação HSL explode perto do branco). Provável causa do forro branco que
// saiu cinza mesmo com amostra (relato do dono, 09/12).
const WHITE_L = 0.92
const OFF_WHITE_L = 0.84
/** Croma máxima (0–1) para um claro ainda contar como branco. */
const WHITE_CHROMA = 0.1

/** Branco ou quase branco: neutro claro, ou claro com croma baixa (branco quente/frio). */
function whiteName(r: number, g: number, b: number): string | null {
  const { l, s } = hsl(r, g, b)
  const chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255
  if (l < OFF_WHITE_L || (s >= 0.12 && chroma >= WHITE_CHROMA)) return null
  const base = l >= WHITE_L ? 'white' : 'off-white'
  const tint = chroma < 0.04 ? '' : r > b ? 'warm ' : b > r ? 'cool ' : ''
  return `${tint}${base}`
}

export function colorName(r: number, g: number, b: number): string {
  const { l, s } = hsl(r, g, b)
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  const tone = l < 0.22 ? 'very dark' : l < 0.4 ? 'dark' : l < 0.62 ? 'mid' : l < 0.82 ? 'light' : 'very light'
  const white = whiteName(r, g, b)
  if (white) return white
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

function hexRgb(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m) return null
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/**
 * Acabamento branco: a cor dominante é branca ou quase, e o resto da paleta é
 * neutro claro (a sombra da foto da amostra, não outra cor). Nesse caso a
 * trava de cor não pode listar os cinzas nem pedir "não clarear".
 */
export function isWhiteFinish(palette: PaletteColor[]): boolean {
  if (!palette.length || !/white/.test(palette[0].name)) return false
  return palette.every(c => {
    const rgb = hexRgb(c.hex)
    if (!rgb) return false
    if (whiteName(...rgb)) return true
    const { l, s } = hsl(...rgb)
    return s < 0.12 && l >= 0.6
  })
}

/** Frase da trava de cor de uma amostra (imagem N). */
export function colourLock(imageIndex: number, surface: string, palette: PaletteColor[]): string {
  if (isWhiteFinish(palette)) {
    return `COLOUR LOCK for ${surface}: image ${imageIndex} is a WHITE finish; its darker pixels are the lighting of the photo, not its colour. ${surface} must read as clean white in the render, as white as the other white surfaces of the scene: not grey, not beige, not dimmed. Scene light may add soft shading and reflections, but the base colour stays white.`
  }
  const cols = palette.map(c => `${c.name} ${c.hex} (~${Math.round(c.share * 100)}%)`).join(', ')
  const darkest = palette.some(c => /dark/.test(c.name))
  return `COLOUR LOCK for ${surface}: the base colours of image ${imageIndex} are ${cols}. Keep exactly these colours and their proportions on ${surface}. Do not lighten, bleach, desaturate or recolour them${darkest ? ', and do not turn the dark tones into white or light tones' : ''}; add no colour that is not in the sample. Scene light may add highlights, reflections and shadows on top, but the base colours stay these.`
}

// ── Cores chapadas do print ─────────────────────────────────────────────────

/** Uma tinta do print, medida em ./finishes. */
export interface FlatFinish {
  hex: string
  name: string
  /** Fração da imagem coberta (0–1). */
  share: number
  /** Regiões da grade 3 × 3 onde a cor aparece, em inglês. */
  where: string[]
}

/**
 * Diz ao motor QUAL cor cada área chapada tem e ONDE ela está. O pedido
 * genérico ("mantenha as cores") foi testado em 23/12/2026 e não segurou a
 * parede cinza-escura que encosta num forro da mesma cor. Na primeira versão
 * deste texto a luminária apagada acendia (3 de 3): daí a frase das luminárias,
 * que sai quando a pessoa pede "Acesas".
 */
export function finishLock(finishes: FlatFinish[], fixturesOn = false): { head: string; tail: string } | null {
  if (!finishes.length) return null
  const list = finishes.map(f => `${f.name} ${f.hex}, about ${Math.round(f.share * 100)}% of the frame (${f.where.join(', ')})`).join('; ')
  const check = finishes.map(f => `${f.name} at the ${f.where.join(', ')}`).join('; ')
  const keepOff = fixturesOn ? '' : ' Dark finishes do not call for extra light: a light fixture that is off in image #1 stays off, with no glow.'
  return {
    head: `SOURCE FINISHES — image #1 is an unlit viewport export: its flat colours are the specified paints and finishes, not shadows and not missing light. Colours measured in image #1: ${list}. Every wall, ceiling, panel and floor area that has one of these colours in image #1 keeps that colour over its whole area. Where a wall and the ceiling share the same colour with no line between them, that wall is painted in that colour too: it is not a white wall in the shade of the ceiling. Scene light may add gradients, highlights and soft shadows on top, but the finish never becomes white, beige or a lighter paint. Areas that are white in image #1 stay white.${keepOff} Only an explicit user direction below that names a surface may change its colour.`,
    tail: `FINAL CHECK before you output: the measured finishes are still there on walls as well as on ceilings and floors (${check}); no wall was repainted white${fixturesOn ? '' : ' and no fixture that is off in image #1 was switched on'}.`,
  }
}

/** Frase do prompt base que mandava ler área chapada como sombra. */
const SCHEMATIC_SHADING = 'Translate schematic shading into photographic light where needed'
const FLAT_COLOURS = 'Light the flat viewport colours photographically without changing them'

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
  /** "Informações do projeto" (era "Acrescentar à cena") — texto livre opcional do usuário. */
  sceneText?: string
  /** Cores escuras chapadas do print. Só entram no que foi medido: interior, luz do original e sem amostra. */
  finishes?: FlatFinish[]
  /** Perfil de prompt do motor (o mesmo do bench). Padrão: orion (MAI). */
  profile?: 'orion' | 'quasar' | 'pulsar' | 'vega'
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
  if (p.variant === 'v2') prompt = `${prompt}\n\n${v2For(p.light, p.projectType, p.fixtures, p.samples.length > 0)}`
  const finishes = p.projectType === 'interior' && p.light === 'original' && !p.samples.length ? finishLock(p.finishes ?? [], p.fixtures === 'on') : null
  if (finishes) prompt = `${finishes.head}\n\n${prompt.replace(SCHEMATIC_SHADING, FLAT_COLOURS)}\n\n${finishes.tail}`
  const lights = fixtureLightsStrong(p.fixtures)
  if (lights) prompt = `${lights.head}\n\n${prompt}\n\n${lights.tail}`
  if (!p.samples.length) return prompt

  const strong = materialSamplesStrong(p.samples)
  const locked = p.samples.filter(s => s.palette.length > 0)
  const locks = p.samples.map((s, i) => colourLock(i + 2, s.surface, s.palette)).filter((_, i) => p.samples[i].palette.length > 0)
  const head = [strong.head, ...locks].join(' ')
  const anyWhite = locked.some(s => isWhiteFinish(s.palette))
  const anyColour = locked.some(s => !isWhiteFinish(s.palette))
  const tail = `${strong.tail}${anyColour ? ' The sample colours are unchanged: not lighter, not whiter.' : ''}${anyWhite ? ' The white samples read clean white, not grey.' : ''}`
  return `${head}\n\n${prompt}\n\n${tail}`
}
