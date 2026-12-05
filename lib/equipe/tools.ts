// Equipe 3.0 · ferramentas. Client-safe.
//
// Uma geração do escritório pertence a uma ferramenta pelo mesmo critério da
// retrospectiva (lib/retrospectiva.ts → toolOf) e da view
// workspace_usage_monthly: em `renders`, ambient 'upscale' = Ampliar, 'video' =
// Animar, os ambients do Apresentar = Apresentar, o resto = Renderizar; `edits`
// = Editar; `vistas` = Spaces (módulo descontinuado, só histórico).

import { toolOf } from '@/lib/retrospectiva'

export const TEAM_TOOLS = ['renderizar', 'editar', 'ampliar', 'animar', 'apresentar', 'spaces'] as const
export type TeamTool = typeof TEAM_TOOLS[number]

export const TEAM_TOOL_LABELS: Record<TeamTool, string> = {
  renderizar: 'Renderizar',
  editar:     'Editar',
  ampliar:    'Ampliar',
  animar:     'Animar',
  apresentar: 'Apresentar',
  spaces:     'Spaces',
}

export function isTeamTool(v: unknown): v is TeamTool {
  return typeof v === 'string' && (TEAM_TOOLS as readonly string[]).includes(v)
}

export type GenerationKind = 'render' | 'edit' | 'vista'

export function isGenerationKind(v: unknown): v is GenerationKind {
  return v === 'render' || v === 'edit' || v === 'vista'
}

/** Ferramenta de uma linha de `renders` pelo ambient. */
export function toolOfRender(ambient: string | null | undefined): TeamTool {
  return toolOf(ambient ?? null)
}

export function toolOfGeneration(kind: GenerationKind, ambient?: string | null): TeamTool {
  if (kind === 'edit') return 'editar'
  if (kind === 'vista') return 'spaces'
  return toolOfRender(ambient)
}
