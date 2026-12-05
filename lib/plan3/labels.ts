// Planta Humanizada 3.0 · nomes dos ambientes. CLIENT-SAFE (só matemática de
// layout e estilo; quem desenha é a tela, num <svg> por cima da imagem, e o
// download assa o mesmo SVG em PNG via lib/apresentar/svg-to-png).
//
// Os nomes não são pedidos ao modelo de imagem: são desenhados por nós nas
// posições que a leitura devolveu (lib/plan3/read). A grafia sai sempre certa
// (nunca "Cozlnha" no material do cliente), a fonte é a da marca, o nome liga
// e desliga sem gerar de novo, e o motor passa a ser escolhido por fidelidade.
//
// Origem: lib/apresentar/plan-labels.ts da PR #242, com a área impressa da
// planta numa linha menor embaixo do nome ("12,40 m²").
//
// Por que no navegador e não no servidor: o sharp rasteriza SVG com as fontes
// do sistema do runtime, e a Geist mora em public/fonts.

import type { Plan3Room } from './vocab'

export interface Plan3LabelLayout {
  name: string
  /** O nome em 1 ou 2 linhas — "Área de Serviço" vira ["Área de", "Serviço"]
   *  quando o ambiente é estreito. É a diferença entre rotular ~60% e ~95%. */
  lines: string[]
  /** Área impressa na planta, quando há e quando cabe. */
  area: string | null
  /** Centro do bloco de texto, em px da imagem. */
  x: number
  y: number
  fontSize: number
  areaFontSize: number
  /** Distância entre linhas, em px. */
  lineHeight: number
}

/** Fonte base como fração da largura da imagem. */
const BASE_RATIO = 0.0165
/** Abaixo disto o rótulo fica ilegível: melhor não desenhar. */
const MIN_RATIO = 0.0085
/** Largura média do glifo em `em`, na Geist em caixa alta com tracking. */
const CHAR_WIDTH_EM = 0.66
/** Fração da largura do ambiente que o rótulo pode ocupar. */
const ROOM_FILL = 0.82
/** Fração da altura do ambiente que o rótulo pode ocupar. */
const ROOM_HEIGHT_FILL = 0.42
/** Entrelinha, em `em`. */
const LINE_HEIGHT_EM = 1.18
/** Linha da área, em relação à fonte do nome. */
const AREA_RATIO = 0.78

/** Quebra no ponto que deixa as duas linhas mais parecidas. Nome de uma palavra
 *  só não quebra (hifenizar nome de ambiente fica feio). */
function splitName(name: string): string[][] {
  const words = name.split(/\s+/).filter(Boolean)
  if (words.length < 2) return [[name]]
  let best: string[] | null = null
  let bestDelta = Infinity
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ')
    const b = words.slice(i).join(' ')
    const delta = Math.abs(a.length - b.length)
    if (delta < bestDelta) { best = [a, b]; bestDelta = delta }
  }
  return best ? [[name], best] : [[name]]
}

/**
 * Posiciona e dimensiona os nomes sobre a imagem. Ambiente pequeno demais para
 * o nome legível sai da lista: banheiro de 1,2 m com "Banheiro" atravessado é
 * pior que banheiro sem nome. A área só entra se couber junto.
 */
export function layoutPlan3Labels(rooms: Plan3Room[], imageWidth: number, imageHeight: number): Plan3LabelLayout[] {
  if (!imageWidth || !imageHeight) return []
  const base = imageWidth * BASE_RATIO
  const floor = imageWidth * MIN_RATIO

  const out: Plan3LabelLayout[] = []
  for (const room of rooms) {
    const name = room.name.trim()
    if (!name) continue
    const roomW = room.w * imageWidth
    const roomH = room.h * imageHeight

    // Uma linha e, se não couber bem, duas: fica a que rende a MAIOR fonte.
    let chosen: { lines: string[]; fontSize: number } | null = null
    for (const lines of splitName(name)) {
      const longest = Math.max(...lines.map(l => l.length))
      const byWidth = (roomW * ROOM_FILL) / (longest * CHAR_WIDTH_EM)
      const byHeight = (roomH * ROOM_HEIGHT_FILL) / (lines.length * LINE_HEIGHT_EM)
      const fontSize = Math.min(base, byWidth, byHeight)
      if (!chosen || fontSize > chosen.fontSize) chosen = { lines, fontSize }
    }
    if (!chosen || chosen.fontSize < floor) continue

    const fontSize = Math.round(chosen.fontSize * 10) / 10
    const lineHeight = Math.round(fontSize * LINE_HEIGHT_EM * 10) / 10
    const areaFontSize = Math.round(fontSize * AREA_RATIO * 10) / 10
    // A área cabe se o bloco com ela ainda couber na altura e na largura.
    const areaText = room.area?.trim() || null
    const blockWithArea = (chosen.lines.length + 1) * lineHeight
    const areaFits = !!areaText
      && blockWithArea <= roomH * 0.6
      && areaText.length * CHAR_WIDTH_EM * areaFontSize <= roomW * ROOM_FILL

    out.push({
      name,
      lines: chosen.lines,
      area: areaFits ? areaText : null,
      x: room.cx * imageWidth,
      y: room.cy * imageHeight,
      fontSize,
      areaFontSize,
      lineHeight,
    })
  }
  return out
}

/** Deslocamento vertical (px) de cada linha em relação ao centro do bloco. */
export function labelLineOffsets(label: Plan3LabelLayout): { name: number[]; area: number | null } {
  const count = label.lines.length + (label.area ? 1 : 0)
  const first = -((count - 1) * label.lineHeight) / 2
  return {
    name: label.lines.map((_, i) => first + i * label.lineHeight),
    area: label.area ? first + label.lines.length * label.lineHeight : null,
  }
}

/** Fonte embutida no PNG do download (svgElementToPngBlob). O SVG rasterizado
 *  é um documento isolado e não enxerga as fontes da página. A família tem que
 *  se chamar 'Geist' para casar com o fallback de labelTextStyle. */
export const PLAN3_LABEL_FONT_FACES = [{ family: 'Geist', url: '/fonts/geist-latin.woff2' }]

/** Estilo do texto: halo branco em vez de plaquinha, como planta humanizada de
 *  escritório resolve legibilidade sobre madeira ou tapete. */
export function plan3LabelStyle(fontSize: number, weight = 500): Record<string, string | number> {
  return {
    // Duas armadilhas conferidas no navegador na #242:
    // 1. sem nome de família ENTRE ASPAS: o estilo vai para dentro de um
    //    atributo no download e aspas aninhadas truncavam o atributo;
    // 2. var(--font-geist) PRECISA do fallback embutido: no SVG isolado a
    //    variável não existe e, sem fallback, o CSS descarta a lista INTEIRA.
    fontFamily: 'var(--font-geist, Geist), Geist, -apple-system, BlinkMacSystemFont, sans-serif',
    fontSize,
    fontWeight: weight,
    letterSpacing: fontSize * 0.08,
    fill: '#1F2124',
    stroke: 'rgba(255,255,255,0.88)',
    // 0,2 em: a 0,3 o contorno engolia a letra nos rótulos pequenos.
    strokeWidth: fontSize * 0.2,
    strokeLinejoin: 'round',
    // Sem isto o contorno é desenhado POR CIMA e o texto some no próprio halo.
    paintOrder: 'stroke',
  }
}
