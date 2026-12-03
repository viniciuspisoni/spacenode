// Catálogo dos plugins — GET /api/sketchup/catalog e /api/integrations/catalog.
//
// Fonte única remota do que o painel do plugin oferece: motores com custo em
// Nodes por resolução, taxonomia completa de presets (segmento →
// espaço/iluminação/elementos, entorno/contexto) e níveis de fidelidade.
// Sem isso cada plugin teria que hardcodar a tabela de preço (Ruby, C++, C#)
// — drift garantido na primeira mudança de catálogo.
//
// Nunca expõe falEndpoint/provider (regra de produto: zero jargão técnico).

import { NextRequest, NextResponse } from 'next/server'
import { getRequestUser } from '@/lib/auth/request-user'
import type { IntegrationPlatform } from '@/lib/integrations/platforms'
import { listAvailableVideoModels } from '@/lib/video/models'
import { VIDEO_TYPE_PRESETS, DEFAULT_VIDEO_TYPE, resolvePresetDefaults, type VideoTypeId } from '@/lib/video/videoPresets'
import { SCENE_TYPES, SCENE_TYPE_ORDER } from '@/lib/video/scenes'
import { DIRECT_UPLOAD_AREAS } from '@/lib/storage/direct-upload'
import {
  ENGINES,
  ENGINE_ORDER,
  DEFAULT_ENGINE,
  DEFAULT_RESOLUTION,
  type Resolution,
} from '@/lib/engines'
import {
  getSegments,
  getEnvironments,
  getLighting,
  getBackgrounds,
  getSceneElements,
  type ProjectType,
} from '@/lib/prompts'
import { DNA_EXTRACTION_COST, getVistaGenerationCost, getAvailableQualities } from '@/lib/spaces/economy'
import { getUpscaleCostNodes, effectiveFactor, MAX_OUTPUT_MP, type ModeId, type Scale } from '@/lib/upscale'
import { PRESET_LABELS_EN } from '@/lib/sketchup/preset-labels-en'
import { PLUGIN_VERSION, PLUGIN_RBZ_PATH, PLUGIN_RELEASE_NOTE } from '@/lib/sketchup/plugin-release'
import {
  APRESENTAR_TOOLS,
  HUMANIZED_PLAN_PROJECT_TYPES,
  HUMANIZED_PLAN_STYLES,
  HUMANIZED_PLAN_LEVELS,
  HUMANIZED_PLAN_DEFAULT_OPTIONS,
} from '@/lib/apresentar/config'
import { ORION_CONFIG } from '@/lib/orion/config'
import { canUseOrion } from '@/lib/orion/access'
import { orionProviderReady } from '@/lib/orion/provider'
import { isModuleEnabled } from '@/lib/nav/modules-config'
import { createAdminClient } from '@/lib/supabase/admin'
import { canUseRender3, render3FlagOn } from '@/lib/render3/access'
import { buildRender3PluginCatalog, RENDER3_CATALOG_I18N_EN } from '@/lib/render3/plugin-catalog'

// i18n EN do painel do plugin: presets (mapa gerado, valor enviado à API
// segue pt-BR) + rótulos estruturais do catálogo. O chrome do painel
// (botões/estados) é traduzido no próprio dialog.
const CATALOG_I18N_EN = {
  presets: PRESET_LABELS_EN,
  ui: {
    projectTypes: { interior: 'Interior', exterior: 'Exterior' } as Record<string, string>,
    backgroundLabels: { interior: 'Visual context', exterior: 'Surroundings' } as Record<string, string>,
    // Sem entrada pro Orion: o painel resolve `catUi(…)[id] || e.tagline`, e os
    // dois lados estão vazios de propósito — o cartão dele mostra só o nome.
    engineTaglines: { vega: 'Premium', pulsar: 'Fast', quasar: 'Special · ~2 min' } as Record<string, string>,
    // Desde a v8 o cartão de TODO motor carrega só o nome (as taglines acima
    // ficam de reserva pra painel antigo): quem explica a escolha é esta
    // linha, que muda com a seleção — igual ao /app/generate.
    engineDescriptions: {
      vega:   'Final delivery. Closest to the model; edits keep what you did not ask to change.',
      pulsar: 'Iteration and volume. Fast exploration at high speed.',
      quasar: 'The house default: finish and fidelity in balance. Takes about 2 minutes.',
      orion:  'High-fidelity engine with a fast response.',
    } as Record<string, string>,
    resolutionNotes: {
      hd: 'Quick tests',
      '2k': 'Ideal for presentations',
      '4k': 'Maximum definition',
    } as Record<string, string>,
    materialFields: {
      piso: 'Floor',
      paredes: 'Walls / finishes',
      teto: 'Ceiling',
      marcenaria: 'Millwork',
      bancadas: 'Countertops',
      esquadrias: 'Window & door frames',
      elementos: 'Special elements',
      fachada: 'Facade cladding',
    } as Record<string, string>,
    categories: {
      residencial: 'Residential',
      comercial: 'Commercial',
      conceito: 'Concept',
    } as Record<string, string>,
    upscaleModes: { fidelity: 'Fidelity' } as Record<string, string>,
    plan: {
      projectTypes: {
        apartamento: 'Apartment', casa: 'House', comercial: 'Retail',
        corporativo: 'Office', paisagismo: 'Landscape',
      } as Record<string, string>,
      styles: {
        clean_tecnico: 'Clean technical', imobiliario_premium: 'Premium listing',
        editorial_minimalista: 'Editorial minimal', aquarelado: 'Watercolour',
        contemporaneo: 'Contemporary',
      } as Record<string, string>,
      levels: { leve: 'Light', equilibrado: 'Balanced', completo: 'Full' } as Record<string, string>,
      options: {
        addFurniture: 'Furniture', addVegetation: 'Planting',
        applyFloorTextures: 'Floor textures', addSoftShadows: 'Soft shadows',
        preserveLines: 'Keep the technical linework', addRoomLabels: 'Room names',
      } as Record<string, string>,
    },
    animar: {
      videoTypes: {
        cinematic: { label: 'Presentation', tagline: 'Subtle, elegant motion that brings the render to life.' },
        detail:    { label: 'Detail',       tagline: 'Highlights materials, light, textures and furniture.' },
        tour:      { label: 'Tour',         tagline: 'A smooth walk through the space, like a guided visit.' },
        reels:     { label: 'Reels',        tagline: 'Vertical and dynamic, ready for Instagram and TikTok.' },
      } as Record<string, { label: string; tagline: string }>,
      engines: {
        'fal-ai/veo3.1/image-to-video': 'Cinematic',
        'fal-ai/kling-video/v2.5-turbo/pro/image-to-video': 'Fast',
      } as Record<string, string>,
    },
    // v11: modo 3.0 do plugin 2.0.0 (luzes e luminárias; nomes dos motores
    // são próprios e não se traduzem).
    render3: RENDER3_CATALOG_I18N_EN,
  },
}

const RESOLUTION_LABELS: Record<Resolution, { label: string; note: string }> = {
  hd: { label: 'HD', note: 'Rápido para testes' },
  '2k': { label: '2K', note: 'Ideal para apresentação' },
  '4k': { label: '4K', note: 'Máxima definição' },
}

// Superfícies válidas pra materialRefs (mesmo vocabulário do /api/generate),
// com rótulo de UI — o plugin usa pra mapear materiais do modelo → superfície.
const MATERIAL_FIELDS: Record<ProjectType, { id: string; label: string }[]> = {
  interior: [
    { id: 'piso', label: 'Piso' },
    { id: 'paredes', label: 'Paredes / Revestimentos' },
    { id: 'teto', label: 'Teto' },
    { id: 'marcenaria', label: 'Marcenaria' },
    { id: 'bancadas', label: 'Bancadas' },
    { id: 'esquadrias', label: 'Portas e caixilhos' },
    { id: 'elementos', label: 'Elementos especiais' },
  ],
  exterior: [
    { id: 'fachada', label: 'Revestimento de fachada' },
    { id: 'piso', label: 'Piso externo / calçada' },
    { id: 'esquadrias', label: 'Esquadrias / caixilhos' },
    { id: 'elementos', label: 'Elementos especiais' },
  ],
}

function taxonomyFor(projectType: ProjectType) {
  return {
    segments: getSegments(projectType).map(segment => ({
      name: segment,
      environments: getEnvironments(projectType, segment),
      lighting: getLighting(projectType, segment),
      sceneElements: getSceneElements(projectType, segment),
    })),
    backgrounds: getBackgrounds(projectType),
    backgroundLabel: projectType === 'exterior' ? 'Entorno' : 'Contexto visual',
    materialFields: MATERIAL_FIELDS[projectType],
  }
}

// ── Animar (v6) ──────────────────────────────────────────────────────────────
// Tipos oferecidos no painel (rótulo curto pro painel de 440 px; tagline vem
// do preset). 'commercial' fica de fora: com aspecto 'auto' (regra do plugin:
// nunca reenquadrar a captura) ele é idêntico ao 'cinematic'.
// only: 'portrait' = só aparece com render vertical; 'interior' = só com
// projectType interior. Nunca expõe promptFragment/provider/tag técnica —
// o `id` do motor é valor opaco exigido pelo /api/video.
const PLUGIN_VIDEO_TYPES: { id: VideoTypeId; label: string; only: 'portrait' | 'interior' | null }[] = [
  { id: 'cinematic', label: 'Apresentação', only: null },
  { id: 'detail',    label: 'Detalhe',      only: null },
  { id: 'tour',      label: 'Tour',         only: 'interior' },
  { id: 'reels',     label: 'Reels',        only: 'portrait' },
]

function buildAnimarCatalog() {
  return {
    // Placeholders Flow/Omni (provider 'google'/'omni') nunca entram: os adapters lançam erro.
    engines: listAvailableVideoModels().filter(m => m.provider === 'fal').map(m => ({
      id: m.id,
      label: m.label,
      description: m.description,
      recommended: !!m.badge,
      estimatedSeconds: Math.round(m.estimatedGenerationMs / 1000),
      durations: m.supportedDurations.map(d => ({ id: d, nodes: m.costInNodes[d] })),
      aspectRatios: m.supportedAspectRatios,
    })),
    videoTypes: PLUGIN_VIDEO_TYPES.map(t => {
      const p = VIDEO_TYPE_PRESETS[t.id]
      const d = resolvePresetDefaults(p)
      return {
        id: t.id, label: t.label, tagline: p.tagline, only: t.only,
        defaults: {
          engine: d.modelId,
          duration: d.duration,
          motion: d.motionId,            // 'auto' ou CameraMotionId — 'auto' = plugin OMITE cameraMotion
          intensity: d.intensity,
          // Regra do plugin: nunca reenquadrar a captura. Só o Reels (que só
          // aparece em retrato) pede 9:16.
          aspectRatio: t.id === 'reels' ? d.aspectRatio : 'auto',
        },
      }
    }),
    scenes: SCENE_TYPE_ORDER.map(id => ({ id, archetype: SCENE_TYPES[id].archetype, aliases: SCENE_TYPES[id].aliases })),
    defaults: { videoType: DEFAULT_VIDEO_TYPE },
    limits: { maxSourceBytes: DIRECT_UPLOAD_AREAS['animar-source'].maxBytes, aspectMin: 0.4, aspectMax: 2.5 },
    // Vira true só quando o falAdapter honrar endImageUrl (PR seguinte).
    endFrame: false,
  }
}

// `platform` só decide o `pluginLatest`: hoje só o SketchUp publica versão
// pelo site (o .rbz). Sem plataforma (ou outra), o campo não vem.
export async function handleCatalog(req: NextRequest, platform: IntegrationPlatform | null) {
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  // Mesmo gate da página e da rota de geração — decidido no SERVIDOR. O
  // painel do plugin só mostra o que vier aqui.
  const orionAllowed =
    (await canUseOrion({ id: user.id, email: user.email })) && orionProviderReady()
  // Renderizar 3.0: o mesmo portão de /app/renderizar-3 e /api/render3/*.
  // Antes do lançamento só a equipe interna recebe o bloco; depois dele o
  // portão abre para todos sem .rbz novo. Falha ao checar = sem 3.0 (o painel
  // fica no clássico, que é o comportamento do plugin 1.9.0). A flag vem
  // antes do cliente admin: com o 3.0 desligado nada toca no banco.
  let render3Allowed = false
  if (render3FlagOn()) {
    try {
      render3Allowed = await canUseRender3(createAdminClient(), { id: user.id, email: user.email })
    } catch {
      render3Allowed = false
    }
  }

  // Ampliar: grade derivada DA PRÓPRIA função de custo (zero drift). O
  // surcharge por megapixel é do INPUT: derivado por sondas na mesma função.
  const upscaleModes: { id: ModeId; label: string; scales: Scale[] }[] = [
    { id: 'fidelity', label: 'Fidelidade', scales: ['2x', '4x'] },
  ]
  const surchargeProbe = (mp: number) =>
    getUpscaleCostNodes({ tab: 'resolution', modeId: 'fidelity', scale: '2x', megapixels: mp }) -
    getUpscaleCostNodes({ tab: 'resolution', modeId: 'fidelity', scale: '2x', megapixels: 0 })
  const upscale = {
    modes: upscaleModes.map(m => ({
      id: m.id,
      label: m.label,
      scales: m.scales.map(s => ({
        id: s,
        baseNodes: getUpscaleCostNodes({ tab: 'resolution', modeId: m.id, scale: s, megapixels: 0 }),
      })),
    })),
    mpSurchargeTiers: [
      { maxMP: 4, add: surchargeProbe(4) },
      { maxMP: 8, add: surchargeProbe(8) },
      { maxMP: 16, add: surchargeProbe(16) },
      { maxMP: null, add: surchargeProbe(17) },
    ],
    maxOutputMP: MAX_OUTPUT_MP,
    // effectiveFactor, não scaleToFactor: o plugin nunca deve receber um fator
    // que o motor não entrega (ver MAX_UPSCALE_FACTOR).
    scaleFactor: { '2x': effectiveFactor('2x'), '4x': effectiveFactor('4x') },
  }

  const spaces = {
    dnaCost: DNA_EXTRACTION_COST,
    maxPrints: 10,
    chunkSize: 4,
    categories: [
      { id: 'residencial', label: 'Residencial' },
      { id: 'comercial', label: 'Comercial' },
      { id: 'conceito', label: 'Conceito' },
    ],
    vistaCosts: ENGINE_ORDER.map(id => ({
      engine: id,
      qualities: getAvailableQualities(id).map(q => ({ id: q, nodes: getVistaGenerationCost(id, q) })),
    })),
  }

  return NextResponse.json({
    // v9: plan — presets da Planta humanizada (o painel captura a planta do
    // modelo e chama a mesma rota do site).
    // v8: engines[].description — o painel explica o motor embaixo da grade,
    // em vez de deixar a escolha por conta de um chavão no cartão.
    // v7: pluginLatest. Distribuímos .rbz fora do Extension Warehouse, então
    // não existe atualização automática — sem isto, quem instalou uma vez
    // nunca fica sabendo que saiu versão nova. O plugin compara com a VERSION
    // dele e avisa; nunca bloqueia.
    // v10 (plugin 1.9.0): engines[].supports.seed. O plugin descarta cache
    // em disco com version < CATALOG_MIN_VERSION, então bump aqui + lá.
    // v11 (plugin 2.0.0): render3 — Renderizar 3.0 no painel, só para quem
    // passa no canUseRender3. Sem o bloco o painel 2.0.0 fica no clássico.
    version: 11,
    ...(platform === 'sketchup'
      ? {
          pluginLatest: {
            version: PLUGIN_VERSION,
            path: PLUGIN_RBZ_PATH,
            note: PLUGIN_RELEASE_NOTE,
          },
        }
      : {}),
    i18n: { en: CATALOG_I18N_EN },
    upscale,
    ...(isModuleEnabled('spaces') ? { spaces } : {}),
    animar: buildAnimarCatalog(),
    ...(render3Allowed ? { render3: buildRender3PluginCatalog() } : {}),
    // Planta humanizada: o plugin captura a planta DO MODELO (topo, projeção
    // paralela, corte) e manda pra mesma rota que o site usa. Os presets vêm
    // daqui pra não existir uma segunda lista em Ruby.
    plan: {
      nodes: APRESENTAR_TOOLS.humanized_plan.nodes ?? 0,
      cutHeightM: 1.2,
      projectTypes: HUMANIZED_PLAN_PROJECT_TYPES,
      styles: HUMANIZED_PLAN_STYLES.map(s => ({ id: s.id, label: s.label, desc: s.desc })),
      levels: HUMANIZED_PLAN_LEVELS.map(l => ({ id: l.id, label: l.label, desc: l.desc })),
      defaults: {
        projectType: 'casa',
        style: 'clean_tecnico',
        level: 'equilibrado',
        options: HUMANIZED_PLAN_DEFAULT_OPTIONS,
      },
      optionOrder: Object.keys(HUMANIZED_PLAN_DEFAULT_OPTIONS),
      optionLabels: {
        addFurniture: 'Mobiliário',
        addVegetation: 'Vegetação',
        applyFloorTextures: 'Texturas de piso',
        addSoftShadows: 'Sombras suaves',
        preserveLines: 'Preservar o traço técnico',
        addRoomLabels: 'Nomes dos ambientes',
      } as Record<string, string>,
    },
    engines: [
      ...ENGINE_ORDER.map(id => {
        const e = ENGINES[id]
        return {
          id,
          name: e.name,
          tagline: e.tagline,
          // v8: o painel mostra a descrição embaixo da grade de motores —
          // sem ela o cartão era um nome de astronomia e um chavão.
          description: e.description,
          // 1.9.0: a seed só chega ao fornecedor em Vega/Pulsar (schema do
          // Seedream não tem). O painel usa pra não prometer lote "com a mesma
          // semente" onde ela não se aplica.
          supports: { seed: id !== 'quasar' },
          resolutions: e.resolutions.map(r => ({
            id: r,
            label: RESOLUTION_LABELS[r].label,
            note: RESOLUTION_LABELS[r].note,
            nodes: e.nodes[r] ?? 0,
          })),
        }
      }),
      // Orion vive FORA do catálogo público (lib/engines) e só entra na
      // resposta quando o servidor autoriza: flag + credencial do fornecedor,
      // o mesmo gate da página /app/generate. Sem isso o painel ofereceria um
      // motor que o /api/generate recusaria com 404. O plugin monta os cards
      // a partir desta lista, então nenhum .rbz novo é necessário.
      ...(orionAllowed
        ? [{
            id: ORION_CONFIG.id,
            name: ORION_CONFIG.name,
            tagline: ORION_CONFIG.tagline,
            description: ORION_CONFIG.description,
            supports: { seed: false },
            resolutions: ORION_CONFIG.resolutions.map(r => ({
              id: r,
              label: RESOLUTION_LABELS[r].label,
              // O "4K" do Orion é UHD (3840 no lado maior, teto do
              // fornecedor), não os 4096 px de Vega/Pulsar.
              note: RESOLUTION_LABELS[r].note,
              nodes: ORION_CONFIG.nodes[r] ?? 0,
            })),
          }]
        : []),
    ],
    // Sem `fidelityLevels`/`defaults.fidelityLevel` desde a v5: o seletor
    // foi descontinuado (fidelidade é sempre máxima). O plugin v0.5.2 em
    // campo lê `fidelityLevels || []` e renderiza a seção vazia — inofensivo.
    defaults: {
      engine: DEFAULT_ENGINE,
      resolution: DEFAULT_RESOLUTION,
    },
    projectTypes: [
      { id: 'interior', label: 'Interior', ...taxonomyFor('interior') },
      { id: 'exterior', label: 'Exterior', ...taxonomyFor('exterior') },
    ],
  })
}
