// ── "Como usar" 3.0 — o passo a passo com caixinhas ─────────────────────────
//
// Conteúdo e regras do tour, sem React (client-safe e testável). A tela mora
// em components/app/GuidedTour.tsx e o casco (abrir, pausar para o Nodi,
// gravar a conclusão) em components/app/WelcomeTour.tsx.
//
// Cada passo aponta para um elemento real marcado com data-tour="<alvo>":
// itens da sidebar (nav-<id do módulo>), o anel de saldo (saldo) e o botão do
// Nodi (nodi). Passo sem alvo abre a caixa no centro. Os alvos ficam no layout
// do /app, então o tour roda em qualquer tela do app, sem navegar.
//
// Regras de texto (manual da marca): direto, específico, sem hype e sem
// número que não venha de import. A dúvida do Nodi de cada passo aponta para
// uma entrada da base (lib/nodi/knowledge/entries.ts) e repete o título dela —
// tests/onboarding-tour.test.ts confere as duas coisas.

/** Abre o tour de qualquer lugar do app: window.dispatchEvent(new Event(TOUR_START_EVENT)). */
export const TOUR_START_EVENT = 'spn:tour:start'

/** Ouvido pela Sidebar: detail true mantém a barra aberta enquanto o passo aponta para ela
 *  (recolhida, ela só abre no hover, e toque não tem hover); false devolve ao normal. */
export const SIDEBAR_TOUR_EXPAND_EVENT = 'spn:sidebar:tour-expand'

/** Versão do fluxo nos eventos de cta_clicked (separa as coortes da introdução anterior). */
export const TOUR_FLOW_VERSION = '2026-12-07'

export type TourStepId =
  | 'inicio'
  | 'renderizar'
  | 'editar'
  | 'entregar'
  | 'apresentar'
  | 'historico'
  | 'nodes'
  | 'nodi'
  | 'comecar'

export interface TourStep {
  id: TourStepId
  /** Onde fica, no eyebrow da caixa ("Criar · Renderizar"). */
  where: string
  title: string
  text: string
  /** Linha curta abaixo do texto, separada por filete. */
  tip?: string
  /** Valores de data-tour destacados juntos. Vazio = caixa no centro, tela toda escurecida. */
  targets: string[]
  /** O alvo está na sidebar: o tour a mantém aberta para o rótulo aparecer. */
  sidebar?: boolean
  /** Módulos (lib/nav/modules-config) que precisam estar habilitados — todos. */
  requires?: string[]
  /** Só com o Nodi ligado (NODI_ENABLED). */
  requiresNodi?: boolean
  /** Dúvida da base do Nodi ligada ao passo ("Perguntar ao Nodi"). */
  nodi?: { kbId: string; title: string }
  /** Passo de abertura (três tempos) ou de escolha do primeiro caminho. */
  kind?: 'intro' | 'start'
}

/** data-tour de um item da sidebar, pelo id do módulo (ou chave fixa: dashboard, historico). */
export const navTarget = (id: string) => `nav-${id}`

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'inicio',
    kind: 'intro',
    where: 'SpaceNode 3.0',
    title: 'Como usar a SpaceNode.',
    text: 'Um passo a passo rápido pela tela de verdade: onde fica cada ferramenta, como os nodes funcionam e onde pedir ajuda.',
    tip: 'Use as setas do teclado para avançar e voltar. Esc fecha.',
    targets: [],
  },
  {
    id: 'renderizar',
    where: 'Criar · Renderizar',
    title: 'Comece pelo Renderizar.',
    text: 'Envie um print do SketchUp, Revit, Archicad ou Blender. Render básico ou foto do projeto também servem. A imagem sai preservando geometria, perspectiva e proporções.',
    tip: 'No SketchUp, a extensão oficial captura a vista e devolve o render na mesma janela.',
    targets: [navTarget('renderizar')],
    sidebar: true,
    requires: ['renderizar'],
    nodi: { kbId: 'renderizar-como', title: 'Como renderizo a partir do meu modelo?' },
  },
  {
    id: 'editar',
    where: 'Criar · Editar',
    title: 'Ajuste um detalhe sem refazer tudo.',
    text: 'Selecione a área e descreva a mudança: um material, a luz, um objeto. O restante da imagem é preservado.',
    tip: 'Se a edição não muda o que foi pedido, ela é descartada e não é cobrada.',
    targets: [navTarget('editar')],
    sidebar: true,
    requires: ['editar'],
    nodi: { kbId: 'editar-como', title: 'Como funciona o Editar?' },
  },
  {
    id: 'entregar',
    where: 'Criar · Ampliar e Animar',
    title: 'Amplie e anime a versão aprovada.',
    text: 'O Ampliar aumenta a resolução e a nitidez para a entrega. O Animar transforma a imagem num vídeo curto de apresentação, com a cena preservada.',
    tip: 'Mais econômico: itere na resolução menor e amplie só a versão final.',
    targets: [navTarget('ampliar'), navTarget('animar')],
    sidebar: true,
    requires: ['ampliar', 'animar'],
    nodi: { kbId: 'ampliar-o-que', title: 'Para que serve o Ampliar?' },
  },
  {
    id: 'apresentar',
    where: 'Criar · Planta humanizada e Blocos 3D',
    title: 'Da planta técnica ao bloco 3D.',
    text: 'A Planta humanizada veste a planta com materiais, mobiliário e sombras para o cliente ler o espaço. O Blocos 3D transforma a foto de um objeto em bloco para SketchUp, Archicad e Revit.',
    targets: [navTarget('planta_humanizada'), navTarget('blocos_3d')],
    sidebar: true,
    requires: ['planta_humanizada', 'blocos_3d'],
    nodi: { kbId: 'planta-humanizada', title: 'O que a Planta humanizada faz?' },
  },
  {
    id: 'historico',
    where: 'Projetos · Histórico',
    title: 'Tudo fica no Histórico.',
    text: 'Renders, edições, ampliações e vídeos ficam guardados, com filtros por tipo e por período. Abra um item para ver os detalhes e baixar de novo.',
    targets: [navTarget('historico')],
    sidebar: true,
    nodi: { kbId: 'historico-onde', title: 'Onde encontro minhas gerações?' },
  },
  {
    id: 'nodes',
    where: 'Sua conta · Nodes',
    title: 'Nodes são o seu saldo.',
    text: 'Cada geração consome nodes, e o custo aparece no botão antes de você confirmar. O anel em volta da sua foto mostra o consumo do plano; clique nele para ver o saldo.',
    tip: 'Se uma geração falha, os nodes voltam para o saldo.',
    targets: ['saldo'],
    sidebar: true,
    nodi: { kbId: 'o-que-sao-nodes', title: 'O que são nodes e como funciona o consumo?' },
  },
  {
    id: 'nodi',
    where: 'Assistente · Nodi',
    title: 'Ficou com dúvida? Chame o Nodi.',
    text: 'O Nodi é o assistente da SpaceNode. Responde dúvidas sobre ferramentas e nodes, analisa uma geração que não saiu como esperado e, se precisar, prepara o chamado para o suporte. Nada é enviado sem a sua revisão.',
    tip: 'Ele fica neste botão, em todas as telas do app.',
    targets: ['nodi'],
    requiresNodi: true,
  },
  {
    id: 'comecar',
    kind: 'start',
    where: 'Primeiro passo',
    title: 'Por onde você quer começar?',
    text: 'Escolha o que você tem em mãos. Vamos guiar você até um resultado que possa avaliar e usar.',
    tip: 'Para rever este passo a passo, clique em Como usar, no fim da barra lateral.',
    targets: [],
  },
]

export interface TourOptions {
  /** NODI_ENABLED no servidor: sem ele, sai o passo do Nodi e o "Perguntar ao Nodi". */
  nodi: boolean
  /** Módulo habilitado (lib/nav/modules-config → isModuleEnabled). */
  isEnabled: (moduleId: string) => boolean
}

/** Passos desta conta: tira o que depende de módulo desligado ou do Nodi desligado. */
export function buildTourSteps({ nodi, isEnabled }: TourOptions, steps: readonly TourStep[] = TOUR_STEPS): TourStep[] {
  return steps
    .filter(step => (step.requires ?? []).every(isEnabled))
    .filter(step => nodi || !step.requiresNodi)
    .map(step => (nodi || !step.nodi ? step : { ...step, nodi: undefined }))
}

/** "02 / 09" do eyebrow. */
export function stepCounter(index: number, total: number): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(index + 1)} / ${pad(total)}`
}

// ── Posição da caixa ─────────────────────────────────────────────────────────

export interface Box { top: number; left: number; width: number; height: number }
export type Placement = 'right' | 'left' | 'bottom' | 'top' | 'center'

export interface CardLayout {
  placement: Placement
  top: number
  left: number
  /** Distância da seta até o início da borda que encosta no alvo (px). */
  arrow: number | null
}

/** Folga entre o destaque e a caixa. */
export const TOUR_GAP = 16
/** Margem mínima da caixa até a borda da janela. */
export const TOUR_MARGIN = 16

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max))

/** União dos retângulos (vários itens da sidebar viram um destaque só). */
export function unionBox(boxes: Box[]): Box | null {
  const visible = boxes.filter(b => b.width > 0 && b.height > 0)
  if (!visible.length) return null
  const top = Math.min(...visible.map(b => b.top))
  const left = Math.min(...visible.map(b => b.left))
  const bottom = Math.max(...visible.map(b => b.top + b.height))
  const right = Math.max(...visible.map(b => b.left + b.width))
  return { top, left, width: right - left, height: bottom - top }
}

/**
 * Onde a caixa (card) cabe em volta do destaque (spot): direita, esquerda,
 * embaixo, em cima — nessa ordem, que é a da leitura com a sidebar à esquerda.
 * Sem destaque ou sem espaço, centro. A seta acompanha o centro do alvo e não
 * passa dos cantos arredondados da caixa.
 */
export function placeCard(
  spot: Box | null,
  card: { width: number; height: number },
  viewport: { width: number; height: number },
): CardLayout {
  const { width: vw, height: vh } = viewport
  const { width: w, height: h } = card
  const center: CardLayout = {
    placement: 'center',
    top: Math.max(TOUR_MARGIN, (vh - h) / 2),
    left: Math.max(TOUR_MARGIN, (vw - w) / 2),
    arrow: null,
  }
  if (!spot) return center

  const corner = 22
  const midY = spot.top + spot.height / 2
  const midX = spot.left + spot.width / 2
  const sideTop = clamp(midY - h / 2, TOUR_MARGIN, vh - h - TOUR_MARGIN)
  const stackLeft = clamp(midX - w / 2, TOUR_MARGIN, vw - w - TOUR_MARGIN)
  const sideArrow = clamp(midY - sideTop, corner, h - corner)
  const stackArrow = clamp(midX - stackLeft, corner, w - corner)

  const right = spot.left + spot.width + TOUR_GAP
  if (right + w <= vw - TOUR_MARGIN && h <= vh - 2 * TOUR_MARGIN) {
    return { placement: 'right', top: sideTop, left: right, arrow: sideArrow }
  }
  const left = spot.left - TOUR_GAP - w
  if (left >= TOUR_MARGIN && h <= vh - 2 * TOUR_MARGIN) {
    return { placement: 'left', top: sideTop, left, arrow: sideArrow }
  }
  const below = spot.top + spot.height + TOUR_GAP
  if (below + h <= vh - TOUR_MARGIN) {
    return { placement: 'bottom', top: below, left: stackLeft, arrow: stackArrow }
  }
  const above = spot.top - TOUR_GAP - h
  if (above >= TOUR_MARGIN) {
    return { placement: 'top', top: above, left: stackLeft, arrow: stackArrow }
  }
  return center
}
