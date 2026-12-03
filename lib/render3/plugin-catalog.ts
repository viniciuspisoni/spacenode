// Renderizar 3.0 no catálogo dos plugins (v11, plugin SketchUp 2.0.0).
//
// O painel do plugin monta o modo 3.0 só com o que vem daqui: motores com
// nome e preço do clique inteiro, as quatro luzes, as luminárias e os tetos
// de amostra e de texto. Mesma regra do resto do catálogo: nada de endpoint,
// fornecedor ou "2 opções / 1 opção" (o seletor mostra só nome e preço,
// decisão do dono em 02/12). `options` vai porque o painel precisa saber
// quantas imagens esperar e quantos lugares abrir na tira de opções.
//
// Quem decide SE o bloco vai na resposta é o handleCatalog (canUseRender3):
// antes do lançamento só a equipe interna vê o 3.0 no plugin.

import { DIRECT_UPLOAD_AREAS } from '@/lib/storage/direct-upload'
import { FIXTURE_LIGHT_LABELS, type FixtureLights } from '@/lib/ai/fixture-lights'
import {
  RENDER3_DEFAULT_ENGINE, RENDER3_ENGINES, RENDER3_ENGINE_ORDER,
  RENDER3_MAX_SAMPLES, RENDER3_SCENE_TEXT_MAX,
} from './config'
import { RENDER3_LIGHTS, type Render3Light } from './prompt'

export const RENDER3_LIGHT_LABELS: Record<Render3Light, string> = {
  original: 'Original', dia: 'Dia', entardecer: 'Entardecer', noite: 'Noite',
}

export const RENDER3_LIGHT_LABELS_EN: Record<Render3Light, string> = {
  original: 'Original', dia: 'Day', entardecer: 'Late afternoon', noite: 'Night',
}

export const FIXTURE_LIGHT_LABELS_EN: Record<FixtureLights, string> = {
  preserve: 'Keep original', on: 'On', off: 'Off',
}

const FIXTURE_ORDER: readonly FixtureLights[] = ['preserve', 'on', 'off']

export function buildRender3PluginCatalog() {
  return {
    engines: RENDER3_ENGINE_ORDER.map(id => {
      const e = RENDER3_ENGINES[id]
      return { id, name: e.name, nodes: e.nodes, options: e.variants.length }
    }),
    defaults: { engine: RENDER3_DEFAULT_ENGINE, light: 'original' as Render3Light, fixtures: 'preserve' as FixtureLights },
    lights: RENDER3_LIGHTS.map(id => ({ id, label: RENDER3_LIGHT_LABELS[id] })),
    fixtures: FIXTURE_ORDER.map(id => ({ id, label: FIXTURE_LIGHT_LABELS[id] })),
    // O 3.0 só gera em 2K (MAI, Seedream e Nano Banana no mesmo teto).
    resolution: '2k',
    // O Histórico (/api/renders/list) devolve renders.engine; o painel troca
    // esse valor pelo nome do motor, como faz com os clássicos.
    historyNames: Object.fromEntries(RENDER3_ENGINE_ORDER.map(id => [RENDER3_ENGINES[id].dbEngine, RENDER3_ENGINES[id].name])),
    limits: {
      maxSamples: RENDER3_MAX_SAMPLES,
      sceneTextMax: RENDER3_SCENE_TEXT_MAX,
      sourceMaxBytes: DIRECT_UPLOAD_AREAS['render-source'].maxBytes,
      sampleMaxBytes: DIRECT_UPLOAD_AREAS['render-material'].maxBytes,
    },
  }
}

export const RENDER3_CATALOG_I18N_EN = {
  lights: RENDER3_LIGHT_LABELS_EN as Record<string, string>,
  fixtures: FIXTURE_LIGHT_LABELS_EN as Record<string, string>,
}
