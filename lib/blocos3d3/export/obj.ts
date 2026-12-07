// Blocos 3D 3.0 · OBJ + MTL (Archicad 29+: "Importar OBJ como objeto GDL";
// Revit 2026+: "Importar forma 3D" dentro de uma família de Mobiliário).
//
// Metros, Z para cima (o Archicad pergunta unidade e eixo na importação; o
// LEIA-ME diz o que escolher). UV com v invertido: o OBJ conta de baixo para
// cima, o glTF de cima para baixo.

import { colorTextureFiles, enc, materialName, num, type ExportBlock, type ExportFile } from './common'

export function exportObj(b: ExportBlock): ExportFile[] {
  const { mesh } = b
  const tex = colorTextureFiles(b)
  const vCount = mesh.positions.length / 3
  const lines: string[] = [
    `# ${b.name} — SpaceNode Blocos 3D`,
    '# Unidade: metro · Eixo Z para cima · Frente voltada para -Y · Origem no chão, no centro da planta',
    `mtllib ${b.slug}.mtl`,
    `o ${materialName(b, 0)}`,
  ]
  for (let i = 0; i < vCount; i++) {
    lines.push(`v ${num(mesh.positions[i * 3], 5)} ${num(mesh.positions[i * 3 + 1], 5)} ${num(mesh.positions[i * 3 + 2], 5)}`)
  }
  if (mesh.uvs) {
    for (let i = 0; i < vCount; i++) lines.push(`vt ${num(mesh.uvs[i * 2], 5)} ${num(1 - mesh.uvs[i * 2 + 1], 5)}`)
  }
  for (let i = 0; i < vCount; i++) {
    lines.push(`vn ${num(mesh.normals[i * 3], 4)} ${num(mesh.normals[i * 3 + 1], 4)} ${num(mesh.normals[i * 3 + 2], 4)}`)
  }
  const ref = (v: number) => (mesh.uvs ? `${v}/${v}/${v}` : `${v}//${v}`)
  for (const g of mesh.groups) {
    lines.push(`usemtl ${materialName(b, g.material)}`)
    lines.push('s 1')
    for (let t = g.start; t < g.start + g.count; t += 3) {
      lines.push(`f ${ref(mesh.indices[t] + 1)} ${ref(mesh.indices[t + 1] + 1)} ${ref(mesh.indices[t + 2] + 1)}`)
    }
  }

  const mtl: string[] = [`# ${b.name} — SpaceNode Blocos 3D`]
  mesh.materials.forEach((m, i) => {
    const [r, g, bl, a] = m.baseColor
    mtl.push('', `newmtl ${materialName(b, i)}`, 'Ka 0 0 0', `Kd ${num(r, 4)} ${num(g, 4)} ${num(bl, 4)}`, 'Ks 0.04 0.04 0.04', 'Ns 10', `d ${num(a ?? 1, 3)}`, 'illum 2')
    const path = tex.byMaterial[i]
    if (path) mtl.push(`map_Kd ${path}`)
  })

  return [
    { path: `${b.slug}.obj`, data: enc(lines.join('\n') + '\n') },
    { path: `${b.slug}.mtl`, data: enc(mtl.join('\n') + '\n') },
    ...tex.files,
  ]
}
