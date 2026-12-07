// Blocos 3D 3.0 · testes do núcleo (malhas sintéticas, sem rede nem custo).

import { describe, expect, it } from 'vitest'
import { unzipSync, strFromU8 } from 'fflate'
import type { BlockMesh } from '@/lib/blocos3d3/mesh/types'
import { readGlb } from '@/lib/blocos3d3/mesh/glb-read'
import { writeGlb } from '@/lib/blocos3d3/mesh/glb-write'
import { alignFootprint, bounds, dimsOf, fitDims, rotateZ, scaleFactors } from '@/lib/blocos3d3/mesh/transform'
import { processBlock } from '@/lib/blocos3d3/process'
import { buildPackage } from '@/lib/blocos3d3/export/package'
import { exportIfc } from '@/lib/blocos3d3/export/ifc'
import { predefinedFor } from '@/lib/blocos3d3/categories'
import { normalizeBlockInfo, normalizeDimsCm, orderedViews, slugify } from '@/lib/blocos3d3/shared'
import { parseBlockReading } from '@/lib/blocos3d3/reading'
import { extractBlockOutputs } from '@/lib/blocos3d3/engines'
import { loadBlockMesh, makePackage, transformBlock } from '@/lib/blocos3d3/client'

/** Caixa Z-up (metros) apoiada no chão, centrada em planta. 24 vértices, 12 triângulos. */
function box(w: number, d: number, h: number): BlockMesh {
  const x = w / 2, y = d / 2
  const faces: [number[][], number[]][] = [
    [[[-x, -y, 0], [x, -y, 0], [x, y, 0], [-x, y, 0]], [0, 0, -1]],
    [[[-x, -y, h], [-x, y, h], [x, y, h], [x, -y, h]], [0, 0, 1]],
    [[[-x, -y, 0], [-x, -y, h], [x, -y, h], [x, -y, 0]], [0, -1, 0]],
    [[[-x, y, 0], [x, y, 0], [x, y, h], [-x, y, h]], [0, 1, 0]],
    [[[-x, -y, 0], [-x, y, 0], [-x, y, h], [-x, -y, h]], [-1, 0, 0]],
    [[[x, -y, 0], [x, -y, h], [x, y, h], [x, y, 0]], [1, 0, 0]],
  ]
  const p: number[] = [], n: number[] = [], uv: number[] = [], idx: number[] = []
  faces.forEach(([quad, normal], f) => {
    quad.forEach((v, i) => { p.push(...v); n.push(...normal); uv.push(i === 1 || i === 2 ? 1 : 0, i >= 2 ? 1 : 0) })
    const b = f * 4
    idx.push(b, b + 2, b + 1, b, b + 3, b + 2)
  })
  return {
    positions: new Float32Array(p),
    normals: new Float32Array(n),
    uvs: new Float32Array(uv),
    indices: new Uint32Array(idx),
    groups: [{ start: 0, count: idx.length, material: 0 }],
    materials: [{ name: 'madeira', baseColor: [0.5, 0.3, 0.2, 1], metallic: 0, roughness: 0.8, doubleSided: false }],
  }
}

const close = (a: number, b: number, eps = 1e-4) => expect(Math.abs(a - b)).toBeLessThan(eps)

describe('ficha e vistas (shared)', () => {
  it('normaliza medidas em cm', () => {
    expect(normalizeDimsCm({ width: '80,5', depth: 0, height: 5000 })).toEqual({ width: 80.5 })
    expect(normalizeDimsCm({})).toBeNull()
    expect(normalizeDimsCm(null)).toBeNull()
  })

  it('exige as vistas em sequência', () => {
    expect(orderedViews({ front: 'f' })).toEqual(['f'])
    expect(orderedViews({ front: 'f', left: 'l', back: 'b' })).toEqual(['f', 'l', 'b'])
    expect(orderedViews({ front: 'f', back: 'b' })).toBeNull()
    expect(orderedViews({})).toBeNull()
  })

  it('gera nome de arquivo sem acento', () => {
    expect(slugify('Poltrona de couro — Ação Ç')).toBe('poltrona-de-couro-acao-c')
    expect(slugify('***')).toBe('bloco')
  })

  it('valida categoria e tipo IFC', () => {
    const a = normalizeBlockInfo({ name: '  Cuba  ', category: 'louca', predefined: 'washhandbasin' })
    expect(a).toMatchObject({ name: 'Cuba', category: 'louca', predefined: 'WASHHANDBASIN' })
    expect(normalizeBlockInfo({ category: 'louca', predefined: 'CHAIR' }).predefined).toBe('NOTDEFINED')
    expect(normalizeBlockInfo({ category: 'nave' })).toMatchObject({ category: 'outro', name: 'Bloco' })
    expect(predefinedFor('sofa')).toBe('SOFA')
  })
})

describe('leitura da foto', () => {
  it('lê JSON cercado e corrige o que vier torto', () => {
    const r = parseBlockReading('```json\n{"nome":"Poltrona de couro caramelo","categoria":"poltrona","tipo_ifc":"CHAIR",' +
      '"medidas_cm":{"largura":"80","profundidade":85.4,"altura":-3},"materiais":["couro caramelo","",7],' +
      '"objeto_unico":false,"aviso":"A foto mostra a sala inteira."}\n```')
    expect(r.info).toMatchObject({ name: 'Poltrona de couro caramelo', category: 'poltrona', predefined: 'CHAIR', materials: ['couro caramelo'] })
    expect(r.info.estimateCm).toEqual({ width: 80, depth: 85.4 })
    expect(r.singleObject).toBe(false)
    expect(r.warning).toBe('A foto mostra a sala inteira.')
  })

  it('recusa texto sem JSON', () => {
    expect(() => parseBlockReading('não sei')).toThrow()
  })
})

describe('saída do motor', () => {
  it('prefere o GLB com PBR do Tripo e pega a prévia', () => {
    const out = extractBlockOutputs({
      model_mesh: { url: 'https://v3b.fal.media/files/a/base.glb' },
      model_urls: { pbr_model: { url: 'https://v3b.fal.media/files/a/pbr.glb' }, fbx: { url: 'https://v3b.fal.media/files/a/m.fbx' } },
      rendered_image: { url: 'https://v3b.fal.media/files/a/preview.webp', content_type: 'image/webp' },
    })
    expect(out).toEqual({ glbUrl: 'https://v3b.fal.media/files/a/pbr.glb', previewUrl: 'https://v3b.fal.media/files/a/preview.webp' })
  })

  it('acha o GLB por tipo quando a URL não tem extensão', () => {
    const out = extractBlockOutputs({ model_glb: { url: 'https://fal.media/files/x/abc', content_type: 'model/gltf-binary' } })
    expect(out.glbUrl).toBe('https://fal.media/files/x/abc')
    expect(extractBlockOutputs({ images: [] }).glbUrl).toBeNull()
  })
})

describe('medidas e eixo', () => {
  it('eixo sem medida acompanha a média dos outros', () => {
    const f = scaleFactors({ width: 2, depth: 1, height: 0.5 }, { width: 1 })
    expect(f).toMatchObject({ sx: 0.5, sy: 0.5, sz: 0.5, stretch: 1 })
    const m = box(2, 1, 0.5)
    const { dims, stretch } = fitDims(m, { width: 1, depth: 1, height: 1 })
    close(dims.width, 1); close(dims.depth, 1); close(dims.height, 1)
    expect(stretch).toBeCloseTo(4, 5)
  })

  it('endireita planta levemente torta e deixa a reta em paz', () => {
    const torto = box(2, 0.6, 0.8)
    rotateZ(torto, (5 * Math.PI) / 180)
    expect(alignFootprint(torto)).toBeCloseTo(-5, 1)
    const d = dimsOf(bounds(torto.positions))
    close(d.width, 2, 1e-3); close(d.depth, 0.6, 1e-3)
    expect(alignFootprint(box(2, 0.6, 0.8))).toBe(0)
  })

  it('GLB vai e volta no mesmo lugar (Y-up no arquivo, Z-up na malha)', () => {
    const glb = writeGlb(box(1.2, 0.5, 0.75), { name: 'Aparador' })
    const back = loadBlockMesh(glb)
    const b = bounds(back.positions)
    close(b.min[0], -0.6); close(b.max[0], 0.6)
    close(b.min[1], -0.25); close(b.max[1], 0.25)
    close(b.min[2], 0); close(b.max[2], 0.75)
    const raw = readGlb(glb) // no arquivo: altura em Y
    const r = dimsOf(bounds(raw.positions))
    close(r.depth, 0.75)
  })
})

describe('montagem do bloco (processBlock)', () => {
  const glb = writeGlb(box(2, 1, 0.5), { name: 'Caixa' })

  it('medida digitada manda', async () => {
    const out = await processBlock({ glb, name: 'Caixa', userDims: { width: 1.6 }, engineMetric: true })
    expect(out.stats.dimsSource).toBe('usuario')
    close(out.dims.width, 1.6, 1e-3); close(out.dims.depth, 0.8, 1e-3); close(out.dims.height, 0.4, 1e-3)
  })

  it('motor métrico vale quando é crível', async () => {
    const out = await processBlock({ glb, name: 'Caixa', engineMetric: true })
    expect(out.stats.dimsSource).toBe('motor')
    close(out.dims.width, 2, 1e-3)
  })

  it('motor métrico que destoa da leitura da foto perde para a estimativa', async () => {
    // Caixa de 2 m no motor; a foto diz ~0,9 m: razão 2,2 → vale a estimativa.
    const out = await processBlock({ glb, name: 'Caixa', engineMetric: true, estimatedDims: { width: 0.9, depth: 0.45, height: 0.22 } })
    expect(out.stats.dimsSource).toBe('estimativa')
    expect(out.dims.width).toBeLessThan(1.2)
    // Dentro de 2/3 a 1,5× do estimado, a do motor continua mandando.
    const ok = await processBlock({ glb, name: 'Caixa', engineMetric: true, estimatedDims: { width: 1.7, depth: 0.9, height: 0.45 } })
    expect(ok.stats.dimsSource).toBe('motor')
    close(ok.dims.width, 2, 1e-3)
  })

  it('estimativa escala por igual, sem esticar', async () => {
    const out = await processBlock({ glb, name: 'Caixa', engineMetric: false, estimatedDims: { width: 3, depth: 3, height: 3 } })
    expect(out.stats.dimsSource).toBe('estimativa')
    close(out.dims.width, 6, 1e-3) // fator único ∛(1,5 × 3 × 6) = 3
    close(out.dims.width / out.dims.depth, 2, 1e-3)
    close(out.dims.depth / out.dims.height, 2, 1e-3)
    const lite = loadBlockMesh(out.lite)
    const b = bounds(lite.positions)
    close(b.min[2], 0, 1e-4); close((b.min[0] + b.max[0]) / 2, 0, 1e-4); close((b.min[1] + b.max[1]) / 2, 0, 1e-4)
  })
})

describe('pacotes', () => {
  const mesh = box(0.8, 0.85, 0.75)
  const block = { mesh, name: 'Poltrona de couro', slug: 'poltrona-de-couro', category: 'poltrona' as const, predefined: 'CHAIR', dims: dimsOf(bounds(mesh.positions)) }
  const liteGlb = writeGlb(mesh, { name: block.name })

  it('SketchUp leva DAE, GLB, DXF e o LEIA-ME', () => {
    const pkg = buildPackage('sketchup', { block, liteGlb })
    expect(pkg.filename).toBe('poltrona-de-couro-sketchup.zip')
    const files = Object.keys(unzipSync(pkg.data)).sort()
    expect(files).toEqual(['LEIA-ME.txt', 'poltrona-de-couro-2d.dxf', 'poltrona-de-couro.dae', 'poltrona-de-couro.glb'])
  })

  it('Archicad e Revit levam OBJ, MTL e IFC', () => {
    const files = Object.keys(unzipSync(buildPackage('bim', { block, liteGlb }).data))
    for (const f of ['poltrona-de-couro.obj', 'poltrona-de-couro.mtl', 'poltrona-de-couro.ifc']) expect(files).toContain(f)
  })

  it('IFC 4 com a classe da categoria', () => {
    const ifc = strFromU8(exportIfc(block).data)
    expect(ifc.startsWith('ISO-10303-21;')).toBe(true)
    expect(ifc).toContain("FILE_SCHEMA(('IFC4'))")
    expect(ifc).toContain('IFCFURNITURE(')
    expect(ifc).toContain('.CHAIR.')
    const cuba = strFromU8(exportIfc({ ...block, category: 'louca', predefined: 'WASHHANDBASIN' }).data)
    expect(cuba).toContain('IFCSANITARYTERMINAL(')
  })

  it('girar a frente troca largura e profundidade e mantém o bloco centrado', () => {
    const { mesh: turned, dims, changed } = transformBlock(box(2, 1, 0.5), 1, null)
    expect(changed).toBe(true)
    close(dims.width, 1); close(dims.depth, 2); close(dims.height, 0.5)
    const b = bounds(turned.positions)
    close((b.min[0] + b.max[0]) / 2, 0); close((b.min[1] + b.max[1]) / 2, 0); close(b.min[2], 0)
    // Um quarto de volta anti-horário (visto de cima) leva a frente (−Y) para
    // +X: a normal da face da frente (3ª face da caixa, vértice 8) diz.
    close(turned.normals[8 * 3], 1)
    expect(transformBlock(box(2, 1, 0.5), 4, null).changed).toBe(false)
  })

  it('motor com frente em +X entra com a frente em −Y', async () => {
    // Caixa "de frente para +X" no glTF: a frente é a face de x máximo. Marca
    // essa face com outro material e confere para onde ela vai.
    const m = box(1, 2, 0.5)
    m.groups = [{ start: 0, count: 30, material: 0 }, { start: 30, count: 6, material: 1 }]
    m.materials = [m.materials[0], { ...m.materials[0], name: 'frente' }]
    const glbFrenteX = writeGlb(m, { name: 'x' })
    // writeGlb leva −Y (frente canônica) para +Z; aqui a frente marcada é +X
    // do canônico, que no glTF continua +X. É o que o Tripo H3.5 entrega.
    const out = await processBlock({ glb: glbFrenteX, name: 'x', engineMetric: true, frontYawDeg: -90 })
    const lite = loadBlockMesh(out.lite)
    const g = lite.groups.find(gr => lite.materials[gr.material].name === 'frente')!
    let ny = 0
    for (let t = g.start; t < g.start + g.count; t++) ny += lite.normals[lite.indices[t] * 3 + 1]
    expect(ny / g.count).toBeLessThan(-0.99)
    close(out.dims.width, 2, 1e-3); close(out.dims.depth, 1, 1e-3)
  })

  it('medida ajustada depois de pronto reescala os arquivos', async () => {
    const pkg = await makePackage({
      kind: 'bim', liteMesh: mesh, liteGlb,
      info: { name: 'Poltrona de couro', category: 'poltrona', predefined: 'CHAIR', materials: [], estimateCm: null },
      target: { width: 1.6, depth: 0.85, height: 0.75 },
    })
    const obj = strFromU8(unzipSync(pkg.data)['poltrona-de-couro.obj'])
    const xs = obj.split('\n').filter(l => l.startsWith('v ')).map(l => Number(l.split(' ')[1]))
    close(Math.max(...xs) - Math.min(...xs), 1.6, 1e-3)
    // A malha da tela não muda.
    close(dimsOf(bounds(mesh.positions)).width, 0.8)
  })
})

describe('mensagem de falha na tela', () => {
  it('mostra só as frases escritas por nós; a crua do provedor vira a genérica', async () => {
    const { userFailureMessage } = await import('@/lib/blocos3d3/view')
    expect(userFailureMessage('A geração passou do tempo limite')).toBe('A geração passou do tempo limite')
    expect(userFailureMessage('A geração não devolveu um modelo 3D')).toBe('A geração não devolveu um modelo 3D')
    expect(userFailureMessage('Unprocessable Entity: image could not be decoded')).toBe('A geração falhou')
    expect(userFailureMessage(null)).toBe('A geração falhou')
  })
})
