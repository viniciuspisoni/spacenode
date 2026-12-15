// lib/ai/fidelity/geometry-align.ts
//
// Geometry score ALINHADO — atrás de flag, fora do gate de produção.
//
// Por que existe (bake-off de motores, Fase 0 — dez/2026): nos 75 dias até
// 15/12/2026 houve 39 tentativas com geometry score 0,00 e TODAS tinham
// aspectDelta > 2% (o motor devolveu um canvas de outro formato). O score
// clássico (./geometry-score) estica o gerado para as dimensões do original
// (`fit: 'fill'`) e ainda desconta até 0,40 de penalidade de aspecto: uma
// imagem com o projeto certo num canvas diferente sai com 0,00 mesmo quando a
// auditoria semântica dá 0,70–1,00. É erro de ALINHAMENTO da régua, não
// (necessariamente) do motor.
//
// O que este módulo faz: quando o formato diverge, testa as hipóteses de
// enquadramento antes de medir —
//   • 'extended': o motor AMPLIOU o canvas (o original está dentro do gerado)
//                 → recorta do gerado uma janela com o aspecto do original;
//   • 'cropped':  o motor CORTOU a cena (o gerado é um pedaço do original)
//                 → recorta do original uma janela com o aspecto do gerado;
// em algumas posições ao longo do eixo que sobra, e fica com a melhor. O score
// de cada hipótese é o `computeGeometryScore` de sempre (nenhuma lógica de
// borda é duplicada aqui).
//
// O que ele NÃO faz: perdoar a mudança de formato. `aspectDelta` (do par
// original) e `coverage` (fração do original que sobrou comparável) saem junto
// — formato alterado continua sendo um problema de entrega, só deixa de zerar
// a medida de geometria.
//
// NÃO é importado por nenhuma rota. O gate do /api/generate segue lendo
// `computeGeometryScore` sem alteração. Flag: RENDER_GEOMETRY_ALIGN=1.
//
// SERVER-ONLY (sharp).

import sharp from 'sharp'
import { computeGeometryScore, type GeometryScoreBreakdown } from './geometry-score'

export type GeometryAlignment = 'none' | 'extended' | 'cropped'

export interface AlignedGeometryScore {
  /** Score clássico, exatamente o que a produção grava. */
  raw: GeometryScoreBreakdown
  /** Melhor score entre as hipóteses de enquadramento (= raw quando o formato bate). */
  aligned: GeometryScoreBreakdown
  alignment: GeometryAlignment
  /** Posição da janela no eixo que sobra, 0..1 (0,5 = centralizada). */
  offset: number
  /** Fração da área do ORIGINAL que entrou na comparação (1 = tudo). */
  coverage: number
  /** aspectDelta do par original, sem alinhamento. */
  aspectDelta: number
}

/** Tolerância de formato do score clássico (2%): abaixo disso nada muda. */
export const ALIGN_ASPECT_TOLERANCE = 0.02
const OFFSETS = [0.5, 0, 0.25, 0.75, 1]

export function geometryAlignEnabled(): boolean {
  return process.env.RENDER_GEOMETRY_ALIGN === '1'
}

interface Size { width: number; height: number }

async function orientedPng(buf: Buffer): Promise<{ data: Buffer } & Size> {
  // .rotate() aplica a orientação EXIF: o metadata() cru devolve largura e
  // altura trocadas em foto de celular deitada.
  const out = await sharp(buf).rotate().png().toBuffer({ resolveWithObject: true })
  return { data: out.data, width: out.info.width, height: out.info.height }
}

/** Janela com o aspecto `targetAspect` dentro de `size`, na posição `offset`. */
export function aspectWindow(size: Size, targetAspect: number, offset: number): { left: number; top: number; width: number; height: number } {
  const aspect = size.width / size.height
  if (aspect > targetAspect) {
    const width = Math.max(1, Math.min(size.width, Math.round(size.height * targetAspect)))
    return { left: Math.round((size.width - width) * offset), top: 0, width, height: size.height }
  }
  const height = Math.max(1, Math.min(size.height, Math.round(size.width / targetAspect)))
  return { left: 0, top: Math.round((size.height - height) * offset), width: size.width, height }
}

export async function computeAlignedGeometryScore(
  originalBuf: Buffer,
  generatedBuf: Buffer,
): Promise<AlignedGeometryScore> {
  const raw = await computeGeometryScore(originalBuf, generatedBuf)
  const [orig, gen] = await Promise.all([orientedPng(originalBuf), orientedPng(generatedBuf)])
  const aspectO = orig.width / orig.height
  const aspectG = gen.width / gen.height
  const aspectDelta = Math.abs(aspectG - aspectO) / aspectO

  if (aspectDelta <= ALIGN_ASPECT_TOLERANCE) {
    return { raw, aligned: raw, alignment: 'none', offset: 0.5, coverage: 1, aspectDelta }
  }

  let best: Omit<AlignedGeometryScore, 'raw' | 'aspectDelta'> = {
    aligned: raw, alignment: 'none', offset: 0.5, coverage: 1,
  }
  const consider = (candidate: Omit<AlignedGeometryScore, 'raw' | 'aspectDelta'>) => {
    if (candidate.aligned.score > best.aligned.score) best = candidate
  }

  for (const offset of OFFSETS) {
    // O original inteiro contra uma janela do gerado (canvas ampliado).
    const winG = aspectWindow(gen, aspectO, offset)
    const cropG = await sharp(gen.data).extract(winG).png().toBuffer()
    consider({
      aligned: await computeGeometryScore(orig.data, cropG),
      alignment: 'extended', offset, coverage: 1,
    })
    // Uma janela do original contra o gerado inteiro (cena cortada).
    const winO = aspectWindow(orig, aspectG, offset)
    const cropO = await sharp(orig.data).extract(winO).png().toBuffer()
    consider({
      aligned: await computeGeometryScore(cropO, gen.data),
      alignment: 'cropped', offset,
      coverage: (winO.width * winO.height) / (orig.width * orig.height),
    })
  }

  return { raw, ...best, aspectDelta }
}
