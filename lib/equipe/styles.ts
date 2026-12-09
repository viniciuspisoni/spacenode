// Equipe 3.0 · estilos da equipe. Client-safe.
//
// Um estilo guarda as escolhas do Renderizar 3.0 que dão a cara do escritório:
// luz, luminárias, motor e o texto de cena ("Informações do projeto"). O gestor
// cria; todo o time aplica no Renderizar 3.0 com um clique, e o padrão já vem
// aplicado ao abrir a ferramenta.
//
// Materiais: o estilo guarda também uma pequena biblioteca de amostras do
// escritório (foto + nome, coluna workspace_styles.samples). Elas NÃO entram
// sozinhas na geração: a amostra é presa à superfície lida em cada print, então
// no Renderizar 3.0 cada superfície ganha "do escritório" para escolher uma
// delas com um clique. A rota do Renderizar 3.0 aceita essas URLs para quem é
// da equipe (lib/equipe/server: teamMaterialUrls).
//
// A lista de luzes repete RENDER3_LIGHTS (lib/render3/prompt) de propósito:
// prompt.ts puxa lib/prompts inteiro e este arquivo vai para o cliente. O teste
// tests/equipe.test.ts garante que as duas listas não se separem.

import type { FixtureLights } from '@/lib/ai/fixture-lights'
import { FIXTURE_LIGHT_LABELS } from '@/lib/ai/fixture-lights'
import { RENDER3_ENGINES, isRender3EngineId, type Render3EngineId } from '@/lib/render3/config'
import type { Render3Light } from '@/lib/render3/prompt'

export const TEAM_STYLE_LIGHTS: readonly Render3Light[] = ['original', 'dia', 'entardecer', 'noite']
export const TEAM_STYLE_LIGHT_LABELS: Record<Render3Light, string> = {
  original: 'Original', dia: 'Dia', entardecer: 'Entardecer', noite: 'Noite',
}
const FIXTURES: readonly FixtureLights[] = ['preserve', 'on', 'off']

export const MAX_TEAM_STYLES = 12
export const TEAM_STYLE_NAME_MAX = 60
export const TEAM_STYLE_SCENE_MAX = 500
/** Bate com o CHECK da coluna workspace_styles.samples (migration 20261206). */
export const MAX_STYLE_MATERIALS = 6
export const MATERIAL_NAME_MAX = 40

/** Amostra de material do escritório: a foto (área render-material do bucket) e o nome. */
export interface TeamMaterial {
  url: string
  name: string
}

export interface TeamStyle {
  id: string
  name: string
  light: Render3Light
  fixtures: FixtureLights
  /** null = o motor padrão do Renderizar 3.0. */
  engine: Render3EngineId | null
  sceneText: string
  materials: TeamMaterial[]
  isDefault: boolean
}

export type TeamStyleInput = Omit<TeamStyle, 'id' | 'isDefault'> & { isDefault?: boolean }

const clean = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''

function isLight(v: unknown): v is Render3Light {
  return typeof v === 'string' && (TEAM_STYLE_LIGHTS as readonly string[]).includes(v)
}
function isFixtures(v: unknown): v is FixtureLights {
  return typeof v === 'string' && (FIXTURES as readonly string[]).includes(v)
}

/** Formato da URL pública de uma amostra enviada pela área render-material. A
 *  posse (de quem é a pasta) é checada no servidor, não aqui. */
const MATERIAL_URL_RE = /^https:\/\/[^/\s]+\/storage\/v1\/object\/public\/space-mestres\/[0-9a-f-]{36}\/render\/material\/[\w.-]+$/i

export function isMaterialUrl(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 500 && MATERIAL_URL_RE.test(v)
}

/** A amostra foi enviada por esta pessoa (pasta dela no bucket)? */
export function isOwnMaterialUrl(url: string, userId: string): boolean {
  return isMaterialUrl(url) && url.includes(`/space-mestres/${userId}/render/material/`)
}

/** Lista de materiais vinda do corpo ou do banco: só URL válida, nome limpo,
 *  sem repetir foto, no máximo MAX_STYLE_MATERIALS. */
function parseMaterials(v: unknown): TeamMaterial[] | null {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v)) return null
  const out: TeamMaterial[] = []
  const seen = new Set<string>()
  for (const raw of v) {
    const m = (raw ?? {}) as Record<string, unknown>
    if (!isMaterialUrl(m.url)) return null
    if (seen.has(m.url)) continue
    seen.add(m.url)
    out.push({ url: m.url, name: clean(m.name, MATERIAL_NAME_MAX) || `Material ${out.length + 1}` })
  }
  return out.length > MAX_STYLE_MATERIALS ? null : out
}

/** Valida o corpo de criação/edição. Campos fora do catálogo são recusados. */
export function parseStyleInput(body: unknown):
  | { ok: true; value: TeamStyleInput }
  | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>
  const name = clean(b.name, TEAM_STYLE_NAME_MAX)
  if (!name) return { ok: false, error: 'Dê um nome ao estilo.' }
  const light = b.light ?? 'original'
  if (!isLight(light)) return { ok: false, error: 'Luz inválida.' }
  const fixtures = b.fixtures ?? 'preserve'
  if (!isFixtures(fixtures)) return { ok: false, error: 'Luminárias inválidas.' }
  const engine = b.engine === null || b.engine === undefined || b.engine === '' ? null : b.engine
  if (engine !== null && !isRender3EngineId(engine)) return { ok: false, error: 'Motor inválido.' }
  const sceneText = clean(b.sceneText, TEAM_STYLE_SCENE_MAX)
  const materials = parseMaterials(b.materials)
  if (!materials) {
    return { ok: false, error: `Materiais inválidos. Envie as amostras de novo (até ${MAX_STYLE_MATERIALS}).` }
  }
  return {
    ok: true,
    value: { name, light, fixtures, engine, sceneText, materials, isDefault: b.isDefault === true },
  }
}

/** Linha do banco → estilo. Valor que saiu do catálogo volta ao neutro. */
export function rowToStyle(row: Record<string, unknown>): TeamStyle {
  return {
    id:        String(row.id),
    name:      String(row.name ?? ''),
    light:     isLight(row.light) ? row.light : 'original',
    fixtures:  isFixtures(row.fixtures) ? row.fixtures : 'preserve',
    engine:    isRender3EngineId(row.engine) ? row.engine : null,
    sceneText: typeof row.scene_text === 'string' ? row.scene_text : '',
    // Banco sem a coluna (antes da migration) ou lista estragada → sem materiais.
    materials: parseMaterials(row.samples) ?? [],
    isDefault: row.is_default === true,
  }
}

/**
 * Estilo → linha. `samples` só vai quando há materiais ou quando é preciso
 * limpar os que o estilo tinha (`clearMaterials`): assim, num banco ainda sem a
 * coluna (antes da migration 20261206), estilo sem material continua salvando.
 */
export function styleToRow(s: TeamStyleInput, opts: { clearMaterials?: boolean } = {}) {
  return {
    name: s.name,
    light: s.light,
    fixtures: s.fixtures,
    engine: s.engine,
    scene_text: s.sceneText,
    ...(s.materials.length || opts.clearMaterials ? { samples: s.materials } : {}),
  }
}

/**
 * Materiais oferecidos no Renderizar 3.0: os do estilo aplicado primeiro,
 * depois os dos outros estilos, sem repetir foto.
 */
export function teamMaterials(list: Pick<TeamStyle, 'id' | 'materials'>[], activeId: string | null): TeamMaterial[] {
  const ordered = [...list].sort((a, b) => Number(b.id === activeId) - Number(a.id === activeId))
  const seen = new Set<string>()
  const out: TeamMaterial[] = []
  for (const s of ordered) {
    for (const m of s.materials) {
      if (seen.has(m.url)) continue
      seen.add(m.url)
      out.push(m)
    }
  }
  return out
}

/** "Entardecer · luminárias acesas · Rigel 3.0". O texto de cena fica de fora. */
export function styleSummary(s: Pick<TeamStyle, 'light' | 'fixtures' | 'engine'>): string {
  return [
    TEAM_STYLE_LIGHT_LABELS[s.light],
    s.fixtures === 'preserve' ? '' : `luminárias ${FIXTURE_LIGHT_LABELS[s.fixtures].toLowerCase()}`,
    s.engine ? RENDER3_ENGINES[s.engine].name : 'motor padrão',
  ].filter(Boolean).join(' · ')
}

/** O painel do Renderizar 3.0 ainda bate com o estilo aplicado? */
export function matchesStyle(
  s: Pick<TeamStyle, 'light' | 'fixtures' | 'engine' | 'sceneText'>,
  current: { light: Render3Light; fixtures: FixtureLights; engine: Render3EngineId; sceneText: string },
  defaultEngine: Render3EngineId,
): boolean {
  return s.light === current.light
    && s.fixtures === current.fixtures
    && (s.engine ?? defaultEngine) === current.engine
    && s.sceneText.trim() === current.sceneText.trim()
}
