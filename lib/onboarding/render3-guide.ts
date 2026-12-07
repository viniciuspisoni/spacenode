// Guia da primeira imagem no Renderizar 3.0 — conteúdo e regras, sem React.
//
// Abre para quem chega pelo "Como usar" (/app/renderizar-3?onboarding=model|photo),
// por /app/renderizar-3#guia ou, sozinho, para a conta que ainda não tem render
// concluído (até ela fechar o guia). Acompanha o estado real da tela em quatro
// passos: Imagem → Ajustes → Renderizar → Conferir.

import { ONBOARDING_PATHS, type RenderOnboardingSource } from '@/lib/onboarding'

export const RENDER3_GUIDE_VERSION = '2026-12-07'
export const RENDER3_GUIDE_SURFACE = 'renderizar_3'
/** + ':' + userId. '1' = a pessoa fechou o guia; ele não abre mais sozinho. */
export const RENDER3_GUIDE_DISMISSED_KEY = 'spn:render3-guide:dismissed'

export type Render3GuidePhase = 'upload' | 'reading' | 'configure' | 'generating' | 'done'

export const RENDER3_GUIDE_STEPS = ['Imagem', 'Ajustes', 'Renderizar', 'Conferir'] as const

/** Passo aceso (1 a 4) em cada fase. Ler a imagem ainda é o passo 1. */
export const RENDER3_GUIDE_ACTIVE: Record<Render3GuidePhase, number> = {
  upload: 1, reading: 1, configure: 2, generating: 3, done: 4,
}

/** A fase sai do estado da tela, nunca de um clique no guia. */
export function render3GuidePhase(s: {
  preparing: boolean
  ready: boolean
  loading: boolean
  hasOutput: boolean
}): Render3GuidePhase {
  if (s.loading) return 'generating'
  if (s.hasOutput) return 'done'
  if (s.preparing) return 'reading'
  if (s.ready) return 'configure'
  return 'upload'
}

/** Abre sozinho? O link do "Como usar" e o #guia abrem sempre; a primeira
 *  visita abre até a pessoa fechar o guia uma vez. */
export function shouldOpenRender3Guide(s: {
  source: RenderOnboardingSource | null
  hash: string
  firstRender: boolean
  dismissed: boolean
}): boolean {
  if (s.source || s.hash === '#guia') return true
  return s.firstRender && !s.dismissed
}

export interface Render3GuideCopy {
  title: string
  text: string
  /** O que conferir antes de enviar (só no passo da imagem, vindo do "Como usar"). */
  checklist?: readonly string[]
}

const UPLOAD: Record<RenderOnboardingSource | 'any', Render3GuideCopy> = {
  model: {
    title: 'Envie uma vista do seu modelo.',
    text: 'Exporte um print do SketchUp, Revit, Archicad ou Blender, num enquadramento que você usaria na apresentação. Ler a imagem não gasta nodes.',
  },
  photo: {
    title: 'Envie a foto do espaço.',
    text: 'Uma foto nítida, com o ambiente inteiro no enquadramento. Ela é a referência da imagem. Ler a foto não gasta nodes.',
  },
  any: {
    title: 'Comece pela sua imagem.',
    text: 'Um print do modelo (SketchUp, Revit, Archicad…), um render básico ou uma foto do projeto. Ler a imagem não gasta nodes.',
  },
}

const COPY: Record<Exclude<Render3GuidePhase, 'upload'>, Render3GuideCopy> = {
  reading: {
    title: 'Lendo o seu projeto…',
    text: 'Identificamos se é interior ou exterior e quais superfícies aparecem na imagem. Leva alguns segundos e não gasta nodes.',
  },
  configure: {
    title: 'Ajuste só o que quiser mudar.',
    text: 'Luz e materiais são opcionais: o que você não pedir fica como no seu modelo. Para trocar um material, anexe a foto do produto na superfície.',
  },
  generating: {
    title: 'Gerando a sua imagem…',
    text: 'Leva alguns instantes. Se a geração falhar, os nodes voltam para o seu saldo.',
  },
  done: {
    title: 'Confira o resultado.',
    text: 'Compare com o original para ver o que mudou. Gostou? Baixe a imagem ou leve para o Editar para ajustar um detalhe.',
  },
}

export function render3GuideCopy(phase: Render3GuidePhase, source: RenderOnboardingSource | null): Render3GuideCopy {
  if (phase !== 'upload') return COPY[phase]
  if (!source) return UPLOAD.any
  return { ...UPLOAD[source], checklist: ONBOARDING_PATHS[source].checklist }
}
