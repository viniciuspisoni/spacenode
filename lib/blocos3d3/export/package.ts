// Blocos 3D 3.0 · pacotes de download (montados no navegador, com fflate).
//
// Um pacote por programa, cada um com o LEIA-ME do caminho de importação que
// funciona hoje (conferido nas ajudas oficiais em 05/12/2026):
//   • SketchUp: COLLADA (.dae, toda versão) + GLB (2025+, com PBR)
//   • Archicad e Revit: OBJ + MTL + texturas (Archicad 29+ "Importar OBJ como
//     objeto GDL"; Revit 2026+ "Importar forma 3D" numa família) + IFC 4
//   • IFC sozinho, símbolo 2D (DXF), GLB de render
// "Tudo" junta o conteúdo de todos.

import { zipSync, type Zippable } from 'fflate'
import { dimsLabel, enc, type ExportBlock, type ExportFile } from './common'
import { exportDae } from './dae'
import { exportObj } from './obj'
import { exportIfc, type IfcOpts } from './ifc'
import { exportDxf, exportPlanSvg, outlines } from './plan'
import { CATEGORIES } from '../categories'

export type PackageKind = 'sketchup' | 'bim' | 'ifc' | 'dxf' | 'render' | 'tudo'

export interface PackageInput {
  block: ExportBlock
  /** GLB leve (já pronto no servidor), para o pacote do SketchUp. */
  liteGlb: Uint8Array
  /** GLB de render, para "render" e "tudo". */
  detailGlb?: Uint8Array | null
  ifc?: IfcOpts
}

export interface PackageResult {
  filename: string
  mime: string
  data: Uint8Array
}

export function readme(b: ExportBlock): string {
  const cat = CATEGORIES[b.category]
  return [
    `${b.name}`,
    `${dimsLabel(b.dims)} (largura × profundidade × altura)`,
    `Gerado no SpaceNode Blocos 3D · ${cat.label} · camada ${cat.layer}`,
    '',
    'Todos os arquivos estão em METROS, com o eixo Z para cima, a frente voltada',
    'para quem olha a vista "Frente" e a origem no chão, no centro da planta.',
    '',
    'SKETCHUP 2025 OU MAIS NOVO',
    `  Arquivo > Importar > ${b.slug}.glb. Vem com os materiais PBR (Photoreal).`,
    '',
    'SKETCHUP (QUALQUER VERSÃO)',
    `  Arquivo > Importar > COLLADA (*.dae) > ${b.slug}.dae. Mantenha a pasta`,
    '  "texturas" ao lado do arquivo. Em Opções, deixe "Mesclar faces coplanares"',
    '  ligado. Para esconder a malha: selecione o bloco, Janela > Suavizar arestas.',
    '',
    'ARCHICAD 29 E 30',
    `  Arquivo > Bibliotecas e Objetos > Importar OBJ como objeto GDL > ${b.slug}.obj.`,
    '  Na janela de opções: unidade METRO e eixo para cima Z. O objeto entra na',
    '  Biblioteca Inserida com as texturas.',
    `  Alternativa BIM: Arquivo > Interoperabilidade > IFC > Mesclar > ${b.slug}.ifc.`,
    '',
    'REVIT 2026 E 2027',
    '  Novo > Família > modelo "Mobiliário métrico" (Metric Furniture). Na família,',
    `  Inserir > Importar forma 3D > ${b.slug}.obj (unidade: metro). Salve como .rfa`,
    '  e carregue no projeto. O OBJ entra como forma de malha na categoria da família.',
    `  Alternativa BIM: Inserir > Vincular IFC > ${b.slug}.ifc.`,
    '',
    'AUTOCAD E DESENHO 2D',
    `  ${b.slug}-2d.dxf traz o contorno em planta, frente e lateral, em metros,`,
    `  uma layer por vista (${cat.layer}-PLANTA, -FRENTE, -LATERAL).`,
    '',
    'RENDER (TWINMOTION, D5, ENSCAPE, LUMION, BLENDER)',
    `  ${b.slug}-render.glb: a versão com mais detalhe e texturas maiores.`,
    '',
    'As medidas vêm do que você informou ou de uma estimativa. Confira antes de',
    'usar em projeto executivo.',
    '',
  ].join('\r\n')
}

function addAll(zip: Zippable, files: ExportFile[]) {
  for (const f of files) zip[f.path] = [f.data, { level: f.path.endsWith('.jpg') || f.path.endsWith('.glb') ? 0 : 6 }]
}

export function buildPackage(kind: PackageKind, input: PackageInput): PackageResult {
  const b = input.block
  if (kind === 'ifc') {
    const f = exportIfc(b, input.ifc)
    return { filename: f.path, mime: 'application/x-step', data: f.data }
  }
  if (kind === 'dxf') {
    const f = exportDxf(b)
    return { filename: f.path, mime: 'application/dxf', data: f.data }
  }
  if (kind === 'render') {
    return { filename: `${b.slug}-render.glb`, mime: 'model/gltf-binary', data: input.detailGlb ?? input.liteGlb }
  }

  const zip: Zippable = {}
  const notes = enc(readme(b))
  zip['LEIA-ME.txt'] = [notes, { level: 6 }]
  const outs = outlines(b.mesh)
  if (kind === 'sketchup' || kind === 'tudo') {
    addAll(zip, exportDae(b))
    zip[`${b.slug}.glb`] = [input.liteGlb, { level: 0 }]
  }
  if (kind === 'bim' || kind === 'tudo') {
    addAll(zip, exportObj(b))
    addAll(zip, [exportIfc(b, input.ifc)])
  }
  if (kind === 'tudo') {
    addAll(zip, [exportDxf(b, outs), exportPlanSvg(b, outs[0])])
    if (input.detailGlb) zip[`${b.slug}-render.glb`] = [input.detailGlb, { level: 0 }]
  } else {
    addAll(zip, [exportDxf(b, outs)])
  }
  const suffix = kind === 'sketchup' ? 'sketchup' : kind === 'bim' ? 'archicad-revit' : 'completo'
  return { filename: `${b.slug}-${suffix}.zip`, mime: 'application/zip', data: zipSync(zip) }
}
