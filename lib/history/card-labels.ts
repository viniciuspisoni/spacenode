// Rótulos dos cartões da grade do Histórico (client-safe).
//
// A grade não carrega config_snapshot nem upscale_meta (lista leve, ver
// lib/history/redact.ts) — então os rótulos saem só das colunas da listagem,
// no MESMO vocabulário do painel de detalhes (lib/history/generation-detail).
// Antes a grade tinha uma tabela de motores própria, que não conhecia os
// motores do 3.0: render do Rigel aparecia como "interior" sem motor nenhum.

import { upscaleProviderLabel, videoEngineLabel } from '@/lib/renderLabels'
import { ANIMAR3_ENGINE_NAMES } from '@/lib/animar3/names'
import { PLAN3_STYLES } from '@/lib/plan3/vocab'
import { engineDisplayLabel, render3LightLabel, resolutionDisplayLabel, sentenceCase } from './generation-detail'
import type { RenderItem } from './list-types'

/** Motores do Animar 3.0 (Polaris 3.0, Capella 3.0): o cartão diz "Animar 3.0". */
const ANIMAR3_MOTORS: ReadonlySet<string> = new Set(Object.values(ANIMAR3_ENGINE_NAMES))

/** Valores de renders.engine do Renderizar 3.0 (lib/render3/config). */
const RENDER3_ENGINE_IDS = new Set(['mai27flash', 'seedream55', 'nb21', 'nb3', 'mai27', 'nbpro'])

/** A Planta clássica e a 3.0 gravam este ambient; a 3.0 usa os motores do 3.0. */
const PLAN_AMBIENT = 'planta humanizada'

export type RenderCardModule = 'render' | 'render3' | 'plan3' | 'upscale' | 'video'

export interface RenderCardLabels {
  module: RenderCardModule
  /** Linha principal do cartão. */
  title: string
  /** Linha secundária (luz, tipo, configuração). */
  sub: string
  /** Motor / produto, em selo sobre a imagem. */
  engine: string | null
  /** HD / 2K / 4K / 8K, quando dá pra saber. */
  quality: string | null
  nodes: number
}

export function renderNodes(r: Pick<RenderItem, 'nodes_charged' | 'cost_credits'>): number {
  return r.nodes_charged ?? r.cost_credits ?? 0
}

export function renderModuleOf(r: Pick<RenderItem, 'ambient' | 'engine'>): RenderCardModule {
  if (r.ambient === 'upscale') return 'upscale'
  if (r.ambient === 'video') return 'video'
  if (!r.engine || !RENDER3_ENGINE_IDS.has(r.engine)) return 'render'
  // Mesmo motor do Renderizar 3.0: o ambient é o que separa a planta do render.
  return r.ambient === PLAN_AMBIENT ? 'plan3' : 'render3'
}

function scaleLabel(v: string | null | undefined): string | null {
  if (!v || v === 'none') return null
  if (v === 'ultra') return 'Ultra'
  return v.replace('x', '×')
}

export function renderCardLabels(r: RenderItem): RenderCardLabels {
  const mod = renderModuleOf(r)
  const nodes = renderNodes(r)

  if (mod === 'upscale') {
    const scale = scaleLabel(r.lighting)
    // style chega como 'upscale:<id>' ou, nas linhas legadas, já traduzido
    // para a label (sanitizeRenderListRow).
    const product = upscaleProviderLabel(r.style) ?? (r.style && !r.style.includes('/') ? r.style : null)
    return {
      module: mod,
      title: r.lighting === 'none' ? 'Aprimoramento' : `Ampliação${scale ? ` ${scale}` : ''}`,
      sub: product ?? 'Ampliar',
      engine: product?.startsWith('Ampliar 3.0') ? 'Ampliar 3.0' : null,
      quality: null,
      nodes,
    }
  }

  if (mod === 'video') {
    // style = label do motor (a listagem traduz o endpoint no servidor).
    const motor = videoEngineLabel(r.style) ?? r.style ?? null
    return {
      module: mod,
      title: 'Animação',
      sub: [r.lighting ? `Vídeo ${r.lighting}` : 'Vídeo', motor].filter(Boolean).join(' · '),
      engine: motor && (motor.startsWith('Animar 3.0') || ANIMAR3_MOTORS.has(motor))
        ? (motor.endsWith(' 3.5') ? 'Animar 3.5' : 'Animar 3.0') : null,
      quality: null,
      nodes,
    }
  }

  if (mod === 'plan3') {
    // style = estilo da planta (lib/plan3/vocab); o motor por trás não aparece.
    return {
      module: mod,
      title: 'Planta humanizada',
      sub: PLAN3_STYLES.find(s => s.id === r.style)?.label ?? '',
      engine: 'Planta Humanizada 3.0',
      quality: resolutionDisplayLabel(r.resolution, null),
      nodes,
    }
  }

  const engine = engineDisplayLabel(r.engine)
  const typeLabel = r.style === 'interior' ? 'Interior' : r.style === 'exterior' ? 'Exterior' : null

  if (mod === 'render3') {
    return {
      module: mod,
      title: typeLabel || sentenceCase(r.ambient) || 'Render',
      sub: [render3LightLabel(r.lighting), engine].filter(Boolean).join(' · '),
      engine,
      quality: resolutionDisplayLabel(r.resolution, null),
      nodes,
    }
  }

  // Renderizar clássico: ambient é o cômodo/vista ("Externo – fachada");
  // style, o tipo (ou um estilo legado legível).
  const styleLabel = typeLabel ?? (r.style && !/[_/]/.test(r.style) ? r.style : null)
  const title = (r.ambient === 'interior' ? 'Interior' : r.ambient === 'exterior' ? 'Exterior' : sentenceCase(r.ambient))
    || sentenceCase(r.lighting) || 'Render'
  return {
    module: mod,
    title,
    // Sem repetir o título ("Interior / Interior · dia").
    sub: [styleLabel, sentenceCase(r.lighting)]
      .filter((v): v is string => !!v && v.toLowerCase() !== title.toLowerCase())
      .filter((v, i, arr) => arr.indexOf(v) === i)
      .join(' · '),
    engine,
    quality: resolutionDisplayLabel(r.resolution, nodes),
    nodes,
  }
}
