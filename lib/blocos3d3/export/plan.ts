// Blocos 3D 3.0 · símbolo 2D: contorno em planta, frente e lateral.
//
// Prancha de arquitetura desenha o móvel em planta; vista e corte pedem a
// silhueta de frente e de lado. As três saem da malha: os triângulos são
// projetados numa grade (rasterização), a grade vira contorno (marching
// squares) e o contorno é simplificado (Douglas-Peucker). Furo também sai
// (o vão de uma cadeira vazada). Vai para o DXF (AutoCAD, e o "Importar
// CAD" do Revit e do Archicad), para o SVG e para o FootPrint do IFC.

import type { BlockMesh, Dims } from '../mesh/types'
import { bounds } from '../mesh/transform'
import { enc, dimsLabel, type ExportBlock, type ExportFile } from './common'
import { CATEGORIES } from '../categories'

export type Projection = 'planta' | 'frente' | 'lateral'

/** Contornos fechados em metros, no plano da projeção ([u0,v0,u1,v1…]). */
export interface Outline {
  projection: Projection
  loops: number[][]
  /** Retângulo da vista (u: min/max, v: min/max). */
  box: { u0: number; u1: number; v0: number; v1: number }
}

const AXES: Record<Projection, [number, number]> = {
  planta: [0, 1],  // x, y (de cima)
  frente: [0, 2],  // x, z (olhando de −Y)
  lateral: [1, 2], // y, z (olhando de +X, o lado direito do objeto)
}

function rasterize(mesh: BlockMesh, ax: [number, number], cell: number, u0: number, v0: number, W: number, H: number): Uint8Array {
  const grid = new Uint8Array(W * H)
  const p = mesh.positions
  const [a, b] = ax
  const flipU = ax[0] === 1 // lateral: quem olha do lado direito vê +Y à esquerda
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const pts: [number, number][] = []
    for (let k = 0; k < 3; k++) {
      const i = mesh.indices[t + k] * 3
      const u = flipU ? -p[i + a] : p[i + a]
      pts.push([(u - u0) / cell, (p[i + b] - v0) / cell])
    }
    const minX = Math.max(0, Math.floor(Math.min(pts[0][0], pts[1][0], pts[2][0])))
    const maxX = Math.min(W - 1, Math.ceil(Math.max(pts[0][0], pts[1][0], pts[2][0])))
    const minY = Math.max(0, Math.floor(Math.min(pts[0][1], pts[1][1], pts[2][1])))
    const maxY = Math.min(H - 1, Math.ceil(Math.max(pts[0][1], pts[1][1], pts[2][1])))
    const [A, B, C] = pts
    const area = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0])
    if (Math.abs(area) < 1e-9) {
      // Triângulo de quina na projeção: marca os vértices (fecha fresta fina).
      for (const q of pts) {
        const x = Math.round(q[0]), y = Math.round(q[1])
        if (x >= 0 && y >= 0 && x < W && y < H) grid[y * W + x] = 1
      }
      continue
    }
    const ccw = area > 0
    const lAB = Math.hypot(B[0] - A[0], B[1] - A[1]) * 0.5
    const lBC = Math.hypot(C[0] - B[0], C[1] - B[1]) * 0.5
    const lCA = Math.hypot(A[0] - C[0], A[1] - C[1]) * 0.5
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5, py = y + 0.5
        // Função de aresta = comprimento × distância: meio pixel de folga por aresta.
        const w0 = (B[0] - A[0]) * (py - A[1]) - (B[1] - A[1]) * (px - A[0])
        const w1 = (C[0] - B[0]) * (py - B[1]) - (C[1] - B[1]) * (px - B[0])
        const w2 = (A[0] - C[0]) * (py - C[1]) - (A[1] - C[1]) * (px - C[0])
        const inside = ccw
          ? w0 >= -lAB && w1 >= -lBC && w2 >= -lCA
          : w0 <= lAB && w1 <= lBC && w2 <= lCA
        if (inside) grid[y * W + x] = 1
      }
    }
  }
  return grid
}

/** Marching squares com ligação dos segmentos em laços fechados (em células). */
function contours(grid: Uint8Array, W: number, H: number): number[][] {
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < W && y < H ? grid[y * W + x] : 0)
  // Pontos nos meios das arestas da célula (x..x+1, y..y+1) em coordenadas de canto.
  const segs: [number, number, number, number][] = []
  for (let y = -1; y < H; y++) {
    for (let x = -1; x < W; x++) {
      const tl = at(x, y + 1), tr = at(x + 1, y + 1), br = at(x + 1, y), bl = at(x, y)
      const c = (tl << 3) | (tr << 2) | (br << 1) | bl
      if (c === 0 || c === 15) continue
      const cx = x + 1, cy = y + 1 // centro da célula = canto comum dos 4 pixels
      const L: [number, number] = [cx - 0.5, cy], R: [number, number] = [cx + 0.5, cy]
      const T: [number, number] = [cx, cy + 0.5], B: [number, number] = [cx, cy - 0.5]
      const add = (p: [number, number], q: [number, number]) => segs.push([p[0], p[1], q[0], q[1]])
      // Sentido único: o lado de dentro fica à esquerda de cada segmento, então
      // o fim de um é o começo do próximo (contorno externo anti-horário).
      switch (c) {
        case 1: add(B, L); break
        case 2: add(R, B); break
        case 3: add(R, L); break
        case 4: add(T, R); break
        case 5: add(B, L); add(T, R); break
        case 6: add(T, B); break
        case 7: add(T, L); break
        case 8: add(L, T); break
        case 9: add(B, T); break
        case 10: add(L, T); add(R, B); break
        case 11: add(R, T); break
        case 12: add(L, R); break
        case 13: add(B, R); break
        case 14: add(L, B); break
      }
    }
  }
  const key = (x: number, y: number) => `${x * 2}|${y * 2}`
  const byStart = new Map<string, number[]>()
  segs.forEach((s, i) => {
    const k = key(s[0], s[1])
    const list = byStart.get(k)
    if (list) list.push(i); else byStart.set(k, [i])
  })
  const used = new Uint8Array(segs.length)
  const loops: number[][] = []
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue
    const loop: number[] = []
    let cur = i
    let guard = 0
    while (cur >= 0 && !used[cur] && guard++ < segs.length + 1) {
      used[cur] = 1
      const s = segs[cur]
      loop.push(s[0], s[1])
      const nextList = byStart.get(key(s[2], s[3])) ?? []
      cur = nextList.find(j => !used[j]) ?? -1
    }
    if (loop.length >= 6) loops.push(loop)
  }
  return loops
}

/** Douglas-Peucker num laço fechado. */
function simplifyLoop(pts: number[], tol: number): number[] {
  const n = pts.length / 2
  if (n <= 4) return pts
  const keep = new Uint8Array(n)
  // Ancora no ponto mais distante do primeiro (laço fechado não tem ponta).
  let far = 0, farD = -1
  for (let i = 1; i < n; i++) {
    const d = (pts[i * 2] - pts[0]) ** 2 + (pts[i * 2 + 1] - pts[1]) ** 2
    if (d > farD) { farD = d; far = i }
  }
  keep[0] = keep[far] = 1
  const stack: [number, number][] = [[0, far], [far, n]]
  while (stack.length) {
    const [s, e] = stack.pop()!
    const ex = pts[(e % n) * 2], ey = pts[(e % n) * 2 + 1]
    const sx = pts[s * 2], sy = pts[s * 2 + 1]
    const dx = ex - sx, dy = ey - sy
    const len = Math.hypot(dx, dy) || 1e-12
    let maxD = -1, idx = -1
    for (let i = s + 1; i < e; i++) {
      const d = Math.abs(dy * pts[i * 2] - dx * pts[i * 2 + 1] + ex * sy - ey * sx) / len
      if (d > maxD) { maxD = d; idx = i }
    }
    if (idx >= 0 && maxD > tol) {
      keep[idx] = 1
      stack.push([s, idx], [idx, e])
    }
  }
  const out: number[] = []
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i * 2], pts[i * 2 + 1])
  return out
}

function loopArea(pts: number[]): number {
  let a = 0
  const n = pts.length / 2
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    a += pts[i * 2] * pts[j * 2 + 1] - pts[j * 2] * pts[i * 2 + 1]
  }
  return a / 2
}

/** Contorno de uma projeção da malha, em metros. `res` = células no lado maior. */
export function outlineOf(mesh: BlockMesh, projection: Projection, res = 360): Outline {
  const ax = AXES[projection]
  const box = bounds(mesh.positions)
  const flipU = ax[0] === 1
  let u0 = box.min[ax[0]], u1 = box.max[ax[0]]
  if (flipU) [u0, u1] = [-u1, -u0]
  const v0 = box.min[ax[1]], v1 = box.max[ax[1]]
  const span = Math.max(u1 - u0, v1 - v0, 1e-6)
  const cell = span / res
  // Uma célula de folga em volta: o contorno não encosta na borda da grade.
  const W = Math.ceil((u1 - u0) / cell) + 2
  const H = Math.ceil((v1 - v0) / cell) + 2
  const grid = rasterize(mesh, ax, cell, u0 - cell, v0 - cell, W, H)
  const minArea = (res * res) * 0.0004 // ignora poeira (0,04% da vista)
  const loops = contours(grid, W, H)
    .filter(l => Math.abs(loopArea(l)) >= minArea)
    .map(l => simplifyLoop(l, 0.75))
    .filter(l => l.length >= 6)
    .map(l => l.map((v, i) => (i % 2 === 0 ? u0 - cell + v * cell : v0 - cell + v * cell)))
  return { projection, loops, box: { u0, u1, v0, v1 } }
}

export function outlines(mesh: BlockMesh): Outline[] {
  return (['planta', 'frente', 'lateral'] as Projection[]).map(p => outlineOf(mesh, p))
}

// ── DXF (R12, ASCII, metros) ─────────────────────────────────────────────────

const LABEL: Record<Projection, string> = { planta: 'PLANTA', frente: 'FRENTE', lateral: 'LATERAL' }

function dxfNum(v: number): string {
  return (Math.round(v * 1e5) / 1e5).toString()
}

/**
 * Planta na origem (centro do objeto); frente abaixo da planta; lateral à
 * direita da frente. Uma layer por vista, mais a de texto.
 */
export function exportDxf(b: ExportBlock, outs = outlines(b.mesh)): ExportFile {
  const d: Dims = b.dims
  const gap = Math.max(0.2, Math.max(d.width, d.depth, d.height) * 0.25)
  const layerBase = CATEGORIES[b.category].layer
  const offset: Record<Projection, [number, number]> = {
    planta: [0, 0],
    frente: [0, -(d.depth / 2 + gap + d.height)],
    lateral: [d.width / 2 + gap + d.depth / 2, -(d.depth / 2 + gap + d.height)],
  }
  const out: string[] = []
  const g = (code: number, value: string | number) => out.push(String(code), String(value))
  g(0, 'SECTION'); g(2, 'HEADER')
  g(9, '$ACADVER'); g(1, 'AC1009')
  g(9, '$INSUNITS'); g(70, 6) // metros
  g(0, 'ENDSEC')
  g(0, 'SECTION'); g(2, 'TABLES')
  g(0, 'TABLE'); g(2, 'LAYER'); g(70, 4)
  const layers = [`${layerBase}-PLANTA`, `${layerBase}-FRENTE`, `${layerBase}-LATERAL`, `${layerBase}-TEXTO`]
  layers.forEach((name, i) => { g(0, 'LAYER'); g(2, name); g(70, 0); g(62, i === 3 ? 8 : 7); g(6, 'CONTINUOUS') })
  g(0, 'ENDTAB'); g(0, 'ENDSEC')
  g(0, 'SECTION'); g(2, 'ENTITIES')
  for (const o of outs) {
    const [ox, oy] = offset[o.projection]
    // Frente e lateral: centro horizontal da vista no ponto de inserção, chão em v = 0.
    const cu = o.projection === 'planta' ? 0 : (o.box.u0 + o.box.u1) / 2
    const layer = `${layerBase}-${LABEL[o.projection]}`
    for (const loop of o.loops) {
      g(0, 'POLYLINE'); g(8, layer); g(66, 1); g(70, 1)
      g(10, 0); g(20, 0); g(30, 0)
      for (let i = 0; i < loop.length; i += 2) {
        g(0, 'VERTEX'); g(8, layer)
        g(10, dxfNum(loop[i] - cu + ox)); g(20, dxfNum(loop[i + 1] + oy)); g(30, 0)
      }
      g(0, 'SEQEND'); g(8, layer)
    }
    const th = Math.max(0.03, Math.max(d.width, d.depth, d.height) * 0.04)
    const ty = o.projection === 'planta' ? -(d.depth / 2) - th * 2 : oy - th * 2
    g(0, 'TEXT'); g(8, `${layerBase}-TEXTO`); g(10, dxfNum(ox - (o.projection === 'planta' ? d.width / 2 : (o.box.u1 - o.box.u0) / 2))); g(20, dxfNum(ty)); g(30, 0); g(40, dxfNum(th)); g(1, LABEL[o.projection])
  }
  const th = Math.max(0.03, Math.max(d.width, d.depth, d.height) * 0.035)
  g(0, 'TEXT'); g(8, `${layerBase}-TEXTO`); g(10, dxfNum(-d.width / 2)); g(20, dxfNum(d.depth / 2 + th * 1.5)); g(30, 0); g(40, dxfNum(th))
  g(1, `${asciiDxf(b.name)} - ${asciiDxf(dimsLabel(d).replace('×', 'x').replace('×', 'x'))}`)
  g(0, 'ENDSEC'); g(0, 'EOF')
  return { path: `${b.slug}-2d.dxf`, data: enc(out.join('\r\n') + '\r\n') }
}

/** DXF R12 é ASCII: acento vira o código \U+ que o AutoCAD entende. */
function asciiDxf(s: string): string {
  return Array.from(s).map(ch => {
    const c = ch.codePointAt(0)!
    return c < 128 ? ch : `\\U+${c.toString(16).toUpperCase().padStart(4, '0')}`
  }).join('')
}

// ── SVG (planta) ─────────────────────────────────────────────────────────────

export function exportPlanSvg(b: ExportBlock, plan = outlineOf(b.mesh, 'planta')): ExportFile {
  const pad = 0.02
  const { u0, u1, v0, v1 } = plan.box
  const w = u1 - u0 + pad * 2, h = v1 - v0 + pad * 2
  // SVG cresce para baixo: v (Y da planta) é invertido. 1 unidade = 1 cm.
  const s = 100
  const path = plan.loops.map(l => {
    const pts: string[] = []
    for (let i = 0; i < l.length; i += 2) pts.push(`${((l[i] - u0 + pad) * s).toFixed(1)} ${((v1 - l[i + 1] + pad) * s).toFixed(1)}`)
    return `M${pts.join('L')}Z`
  }).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${(w * s).toFixed(1)} ${(h * s).toFixed(1)}" width="${(w * s).toFixed(1)}mm" height="${(h * s).toFixed(1)}mm">` +
    `<title>${b.name.replace(/[<&>]/g, '')} — planta (1 unidade = 1 cm)</title>` +
    `<path d="${path}" fill="none" stroke="#000" stroke-width="0.6" fill-rule="evenodd" vector-effect="non-scaling-stroke"/></svg>\n`
  return { path: `${b.slug}-planta.svg`, data: enc(svg) }
}
