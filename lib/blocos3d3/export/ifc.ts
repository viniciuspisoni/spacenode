// Blocos 3D 3.0 · IFC 4 (ReferenceView) — o bloco como objeto BIM.
//
// Abre no Archicad (Arquivo > Interoperabilidade > IFC > Mesclar, ou abrir), no
// Revit (Vincular/Abrir IFC), no BIMcollab, no Solibri e em qualquer visualizador.
// O que vai junto, além da geometria:
//   • classe e tipo certos (IfcFurniture SOFA, IfcSanitaryTerminal…), com o
//     IfcXxxType ligado por IfcRelDefinesByType
//   • medidas nominais (Pset_FurnitureTypeCommon nos móveis) e um Pset próprio
//     com largura, profundidade, altura, categoria e origem
//   • geometria em malha triangulada (IfcTriangulatedFaceSet), uma por parte de
//     cor (export/colors), com estilo de superfície e material por parte
//   • caixa envolvente ('Box') e contorno em planta ('FootPrint') para quem
//     desenha a planta a partir do IFC
// Metros. Escrito à mão (texto STEP), sem dependência, no navegador.

import { CATEGORIES } from '../categories'
import type { ColorParts } from './colors'
import { dimsLabel, enc, type ExportBlock, type ExportFile } from './common'
import { outlineOf } from './plan'

const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$'

/** GlobalId do IFC: 128 bits aleatórios em 22 caracteres (base 64 do IFC). */
export function ifcGuid(rand: (n: number) => Uint8Array = defaultRandom): string {
  const b = rand(16)
  const enc64 = (v: number, len: number) => {
    let s = ''
    for (let i = 0; i < len; i++) { s = B64[v % 64] + s; v = Math.floor(v / 64) }
    return s
  }
  let out = enc64(b[0], 2)
  for (let i = 1; i < 16; i += 3) out += enc64((b[i] << 16) + (b[i + 1] << 8) + b[i + 2], 4)
  return out
}

function defaultRandom(n: number): Uint8Array {
  const a = new Uint8Array(n)
  globalThis.crypto.getRandomValues(a)
  return a
}

/** Texto STEP: aspas e barra dobradas, fora do ASCII em \X2\…\X0\. */
export function ifcString(s: string): string {
  let out = "'"
  let wide = ''
  const flush = () => { if (wide) { out += `\\X2\\${wide}\\X0\\`; wide = '' } }
  for (const ch of s) {
    const code = ch.codePointAt(0)!
    if (code >= 32 && code < 127) {
      flush()
      out += ch === "'" ? "''" : ch === '\\' ? '\\\\' : ch
    } else if (code >= 127) {
      if (code > 0xffff) {
        const v = code - 0x10000
        wide += (0xd800 + (v >> 10)).toString(16).toUpperCase().padStart(4, '0')
        wide += (0xdc00 + (v & 0x3ff)).toString(16).toUpperCase().padStart(4, '0')
      } else {
        wide += code.toString(16).toUpperCase().padStart(4, '0')
      }
    }
  }
  flush()
  return out + "'"
}

/** Real do STEP: sempre com ponto decimal. */
function real(v: number, digits = 6): string {
  const r = Math.round(v * 10 ** digits) / 10 ** digits
  const s = (Object.is(r, -0) ? 0 : r).toString()
  if (s.includes('e') || s.includes('E')) return r.toFixed(digits)
  return s.includes('.') ? s : `${s}.`
}

const TYPE_CLASS: Record<string, string> = {
  IfcFurniture: 'IfcFurnitureType',
  IfcSanitaryTerminal: 'IfcSanitaryTerminalType',
  IfcLightFixture: 'IfcLightFixtureType',
  IfcElectricAppliance: 'IfcElectricApplianceType',
  IfcBuildingElementProxy: 'IfcBuildingElementProxyType',
}

export interface IfcOpts {
  /** Partes de cor (colors.colorParts). Sem elas, uma parte cinza-clara. */
  parts?: ColorParts | null
  /** Nome de cada parte (ex.: materiais lidos da foto). */
  partNames?: string[]
  now?: Date
  rand?: (n: number) => Uint8Array
}

export function exportIfc(b: ExportBlock, opts: IfcOpts = {}): ExportFile {
  const rand = opts.rand ?? defaultRandom
  const guid = () => ifcString(ifcGuid(rand))
  const now = opts.now ?? new Date()
  const cat = CATEGORIES[b.category]
  const lines: string[] = []
  let id = 0
  const add = (expr: string) => { id += 1; lines.push(`#${id}=${expr};`); return `#${id}` }

  // ── Contexto, unidades, projeto ─────────────────────────────────────────────
  const origin = add('IFCCARTESIANPOINT((0.,0.,0.))')
  const zDir = add('IFCDIRECTION((0.,0.,1.))')
  const xDir = add('IFCDIRECTION((1.,0.,0.))')
  const place3 = add(`IFCAXIS2PLACEMENT3D(${origin},${zDir},${xDir})`)
  const ctx = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${place3},$)`)
  const bodyCtx = add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${ctx},$,.MODEL_VIEW.,$)`)
  const boxCtx = add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Box','Model',*,*,*,*,${ctx},$,.MODEL_VIEW.,$)`)
  const origin2 = add('IFCCARTESIANPOINT((0.,0.))')
  const place2 = add(`IFCAXIS2PLACEMENT2D(${origin2},$)`)
  const planCtx = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Plan',2,1.E-05,${place2},$)`)
  const footCtx = add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('FootPrint','Plan',*,*,*,*,${planCtx},$,.PLAN_VIEW.,$)`)
  const uLen = add('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)')
  const uArea = add('IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)')
  const uVol = add('IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)')
  const uAng = add('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)')
  const units = add(`IFCUNITASSIGNMENT((${uLen},${uArea},${uVol},${uAng}))`)
  const project = add(`IFCPROJECT(${guid()},$,${ifcString(b.name)},${ifcString('Bloco gerado no SpaceNode Blocos 3D')},$,$,$,(${ctx},${planCtx}),${units})`)

  const sitePl = add(`IFCLOCALPLACEMENT($,${place3})`)
  const site = add(`IFCSITE(${guid()},$,'Terreno',$,$,${sitePl},$,$,.ELEMENT.,$,$,$,$,$)`)
  const bldPl = add(`IFCLOCALPLACEMENT(${sitePl},${place3})`)
  const building = add(`IFCBUILDING(${guid()},$,${ifcString('Edifício')},$,$,${bldPl},$,$,.ELEMENT.,$,$,$)`)
  const stPl = add(`IFCLOCALPLACEMENT(${bldPl},${place3})`)
  const storey = add(`IFCBUILDINGSTOREY(${guid()},$,${ifcString('Térreo')},$,$,${stPl},$,$,.ELEMENT.,0.)`)
  add(`IFCRELAGGREGATES(${guid()},$,$,$,${project},(${site}))`)
  add(`IFCRELAGGREGATES(${guid()},$,$,$,${site},(${building}))`)
  add(`IFCRELAGGREGATES(${guid()},$,$,$,${building},(${storey}))`)

  // ── Geometria por parte de cor ──────────────────────────────────────────────
  const { mesh } = b
  const triCount = mesh.indices.length / 3
  const parts = opts.parts && opts.parts.palette.length
    ? opts.parts
    : { palette: [[0.82, 0.82, 0.8] as [number, number, number]], assignment: new Uint8Array(triCount) }
  const items: string[] = []
  const materials: string[] = []
  parts.palette.forEach((rgb, pi) => {
    const remap = new Map<number, number>()
    const coords: string[] = []
    const tris: string[] = []
    for (let t = 0; t < triCount; t++) {
      if (parts.assignment[t] !== pi) continue
      const idx: number[] = []
      for (let k = 0; k < 3; k++) {
        const v = mesh.indices[t * 3 + k]
        let n = remap.get(v)
        if (n == null) {
          n = remap.size + 1
          remap.set(v, n)
          coords.push(`(${real(mesh.positions[v * 3], 5)},${real(mesh.positions[v * 3 + 1], 5)},${real(mesh.positions[v * 3 + 2], 5)})`)
        }
        idx.push(n)
      }
      tris.push(`(${idx.join(',')})`)
    }
    if (!tris.length) return
    const pts = add(`IFCCARTESIANPOINTLIST3D((${coords.join(',')}))`)
    const fs = add(`IFCTRIANGULATEDFACESET(${pts},$,$,(${tris.join(',')}),$)`)
    const partName = opts.partNames?.[pi] ?? (parts.palette.length > 1 ? `${cat.label} ${pi + 1}` : cat.label)
    const colour = add(`IFCCOLOURRGB(${ifcString(partName)},${real(rgb[0], 4)},${real(rgb[1], 4)},${real(rgb[2], 4)})`)
    const shading = add(`IFCSURFACESTYLESHADING(${colour},0.)`)
    const style = add(`IFCSURFACESTYLE(${ifcString(partName)},.BOTH.,(${shading}))`)
    add(`IFCSTYLEDITEM(${fs},(${style}),$)`)
    const mat = add(`IFCMATERIAL(${ifcString(partName)},$,$)`)
    const matStyled = add(`IFCSTYLEDITEM($,(${style}),$)`)
    const matRep = add(`IFCSTYLEDREPRESENTATION(${bodyCtx},'Style','Material',(${matStyled}))`)
    add(`IFCMATERIALDEFINITIONREPRESENTATION($,$,(${matRep}),${mat})`)
    items.push(fs)
    materials.push(mat)
  })

  const body = add(`IFCSHAPEREPRESENTATION(${bodyCtx},'Body','Tessellation',(${items.join(',')}))`)
  const d = b.dims
  const boxCorner = add(`IFCCARTESIANPOINT((${real(-d.width / 2)},${real(-d.depth / 2)},0.))`)
  const bbox = add(`IFCBOUNDINGBOX(${boxCorner},${real(d.width)},${real(d.depth)},${real(d.height)})`)
  const boxRep = add(`IFCSHAPEREPRESENTATION(${boxCtx},'Box','BoundingBox',(${bbox}))`)
  const reps = [body, boxRep]
  const plan = outlineOf(mesh, 'planta')
  const curves = plan.loops.map(loop => {
    const ptsRefs: string[] = []
    for (let i = 0; i < loop.length; i += 2) ptsRefs.push(add(`IFCCARTESIANPOINT((${real(loop[i], 4)},${real(loop[i + 1], 4)}))`))
    ptsRefs.push(ptsRefs[0])
    return add(`IFCPOLYLINE((${ptsRefs.join(',')}))`)
  })
  if (curves.length) reps.push(add(`IFCSHAPEREPRESENTATION(${footCtx},'FootPrint','Curve2D',(${curves.join(',')}))`))
  const shape = add(`IFCPRODUCTDEFINITIONSHAPE($,$,(${reps.join(',')}))`)

  // ── Elemento, tipo e propriedades ───────────────────────────────────────────
  const predefined = b.predefined
  const objectType = predefined === 'USERDEFINED' ? ifcString(cat.label) : '$'
  const elPl = add(`IFCLOCALPLACEMENT(${stPl},${place3})`)
  const element = add(`${cat.ifcClass.toUpperCase()}(${guid()},$,${ifcString(b.name)},${ifcString(dimsLabel(d))},${objectType},${elPl},${shape},$,.${predefined}.)`)
  add(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${guid()},$,$,$,(${element}),${storey})`)

  const len = (name: string, v: number) => add(`IFCPROPERTYSINGLEVALUE(${ifcString(name)},$,IFCPOSITIVELENGTHMEASURE(${real(Math.max(v, 1e-6))}),$)`)
  const label = (name: string, v: string) => add(`IFCPROPERTYSINGLEVALUE(${ifcString(name)},$,IFCLABEL(${ifcString(v)}),$)`)
  const typePsets: string[] = []
  if (cat.ifcClass === 'IfcFurniture') {
    const props = [len('NominalLength', d.width), len('NominalDepth', d.depth), len('NominalHeight', d.height),
      add(`IFCPROPERTYSINGLEVALUE('IsBuiltIn',$,IFCBOOLEAN(.F.),$)`)]
    typePsets.push(add(`IFCPROPERTYSET(${guid()},$,'Pset_FurnitureTypeCommon',$,(${props.join(',')}))`))
  }
  const typeClass = TYPE_CLASS[cat.ifcClass]
  const typeTail = typeClass === 'IfcFurnitureType' ? `.NOTDEFINED.,.${predefined}.` : `.${predefined}.`
  const type = add(`${typeClass.toUpperCase()}(${guid()},$,${ifcString(b.name)},$,$,${typePsets.length ? `(${typePsets.join(',')})` : '$'},$,$,${objectType},${typeTail})`)
  add(`IFCRELDEFINESBYTYPE(${guid()},$,$,$,(${element}),${type})`)

  const own = [
    len('Largura', d.width), len('Profundidade', d.depth), len('Altura', d.height),
    label('Categoria', cat.label), label('Camada', cat.layer),
    label('Origem', 'SpaceNode Blocos 3D'), label('Data', now.toISOString().slice(0, 10)),
  ]
  const ownPset = add(`IFCPROPERTYSET(${guid()},$,'SpaceNode_Bloco',$,(${own.join(',')}))`)
  add(`IFCRELDEFINESBYPROPERTIES(${guid()},$,$,$,(${element}),${ownPset})`)

  if (materials.length) {
    const constituents = materials.map((m, i) => add(`IFCMATERIALCONSTITUENT(${ifcString(opts.partNames?.[i] ?? `Parte ${i + 1}`)},$,${m},$,$)`))
    const set = add(`IFCMATERIALCONSTITUENTSET(${ifcString(b.name)},$,(${constituents.join(',')}))`)
    add(`IFCRELASSOCIATESMATERIAL(${guid()},$,$,$,(${element}),${set})`)
  }

  const stamp = now.toISOString().replace(/\.\d+Z$/, '')
  const header = [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');",
    `FILE_NAME(${ifcString(`${b.slug}.ifc`)},'${stamp}',(''),('SpaceNode'),'SpaceNode Blocos 3D 3.0','SpaceNode Blocos 3D 3.0','');`,
    "FILE_SCHEMA(('IFC4'));",
    'ENDSEC;',
    'DATA;',
  ]
  const text = [...header, ...lines, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n')
  return { path: `${b.slug}.ifc`, data: enc(text) }
}
