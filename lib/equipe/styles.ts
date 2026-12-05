// Equipe 3.0 · estilos da equipe. Client-safe.
//
// Um estilo guarda as escolhas do Renderizar 3.0 que dão a cara do escritório:
// luz, luminárias, motor e o texto de cena ("Acrescentar à cena"). O gestor
// cria; todo o time aplica no Renderizar 3.0 com um clique, e o padrão já vem
// aplicado ao abrir a ferramenta. Materiais por amostra ficam fora: a amostra é
// presa à superfície lida em cada print.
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

export interface TeamStyle {
  id: string
  name: string
  light: Render3Light
  fixtures: FixtureLights
  /** null = o motor padrão do Renderizar 3.0. */
  engine: Render3EngineId | null
  sceneText: string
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
  return {
    ok: true,
    value: { name, light, fixtures, engine, sceneText, isDefault: b.isDefault === true },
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
    isDefault: row.is_default === true,
  }
}

export function styleToRow(s: TeamStyleInput) {
  return {
    name: s.name,
    light: s.light,
    fixtures: s.fixtures,
    engine: s.engine,
    scene_text: s.sceneText,
  }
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
