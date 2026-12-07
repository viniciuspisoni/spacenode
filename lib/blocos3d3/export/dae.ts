// Blocos 3D 3.0 · COLLADA 1.4.1 (.dae) — o formato que TODA versão do
// SketchUp importa com textura (Arquivo > Importar > COLLADA). Unidade metro e
// Z para cima declarados no <asset>: o SketchUp respeita os dois.

import { colorTextureFiles, enc, materialName, num, type ExportBlock, type ExportFile } from './common'

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function floats(a: ArrayLike<number>, digits: number, map?: (v: number, i: number) => number): string {
  const parts = new Array<string>(a.length)
  for (let i = 0; i < a.length; i++) parts[i] = num(map ? map(a[i], i) : a[i], digits)
  return parts.join(' ')
}

export function exportDae(b: ExportBlock, now = new Date()): ExportFile[] {
  const { mesh } = b
  const tex = colorTextureFiles(b)
  const vCount = mesh.positions.length / 3
  const id = 'bloco'
  const iso = now.toISOString().replace(/\.\d+Z$/, 'Z')

  const images = tex.byMaterial
    .map((path, i) => (path ? `    <image id="img${i}" name="img${i}"><init_from>${xml(path)}</init_from></image>` : ''))
    .filter(Boolean)
    .join('\n')

  const effects = mesh.materials.map((m, i) => {
    const path = tex.byMaterial[i]
    const diffuse = path
      ? `<texture texture="samp${i}" texcoord="UVSET0"/>`
      : `<color>${floats(m.baseColor.slice(0, 3), 4)} 1</color>`
    const params = path
      ? `<newparam sid="surf${i}"><surface type="2D"><init_from>img${i}</init_from></surface></newparam>` +
        `<newparam sid="samp${i}"><sampler2D><source>surf${i}</source></sampler2D></newparam>`
      : ''
    return `    <effect id="fx${i}"><profile_COMMON>${params}<technique sid="common"><lambert><diffuse>${diffuse}</diffuse></lambert></technique>` +
      `${m.doubleSided ? '<extra><technique profile="GOOGLEEARTH"><double_sided>1</double_sided></technique></extra>' : ''}</profile_COMMON></effect>`
  }).join('\n')

  const materials = mesh.materials
    .map((_, i) => `    <material id="mat${i}" name="${xml(materialName(b, i))}"><instance_effect url="#fx${i}"/></material>`)
    .join('\n')

  const uv = mesh.uvs
  const inputs = (offset = 0) =>
    `<input semantic="VERTEX" source="#${id}-vtx" offset="${offset}"/><input semantic="NORMAL" source="#${id}-nrm" offset="${offset}"/>` +
    (uv ? `<input semantic="TEXCOORD" source="#${id}-uv" offset="${offset}" set="0"/>` : '')
  const triangles = mesh.groups.map(g => {
    const p = Array.from(mesh.indices.subarray(g.start, g.start + g.count)).join(' ')
    return `        <triangles material="sym${g.material}" count="${g.count / 3}">${inputs()}<p>${p}</p></triangles>`
  }).join('\n')

  const binds = mesh.materials
    .map((_, i) => `<instance_material symbol="sym${i}" target="#mat${i}"><bind_vertex_input semantic="UVSET0" input_semantic="TEXCOORD" input_set="0"/></instance_material>`)
    .join('')

  const doc = `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
  <asset>
    <contributor><authoring_tool>SpaceNode Blocos 3D 3.0</authoring_tool></contributor>
    <created>${iso}</created><modified>${iso}</modified>
    <title>${xml(b.name)}</title>
    <unit name="meter" meter="1"/>
    <up_axis>Z_UP</up_axis>
  </asset>
${images ? `  <library_images>
${images}
  </library_images>
` : ""}  <library_effects>
${effects}
  </library_effects>
  <library_materials>
${materials}
  </library_materials>
  <library_geometries>
    <geometry id="${id}-geo" name="${xml(b.name)}">
      <mesh>
        <source id="${id}-pos"><float_array id="${id}-pos-arr" count="${vCount * 3}">${floats(mesh.positions, 5)}</float_array>
          <technique_common><accessor source="#${id}-pos-arr" count="${vCount}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
        <source id="${id}-nrm"><float_array id="${id}-nrm-arr" count="${vCount * 3}">${floats(mesh.normals, 4)}</float_array>
          <technique_common><accessor source="#${id}-nrm-arr" count="${vCount}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
${uv ? `        <source id="${id}-uv"><float_array id="${id}-uv-arr" count="${vCount * 2}">${floats(uv, 5, (v, i) => (i % 2 ? 1 - v : v))}</float_array>
          <technique_common><accessor source="#${id}-uv-arr" count="${vCount}" stride="2"><param name="S" type="float"/><param name="T" type="float"/></accessor></technique_common></source>\n` : ''}        <vertices id="${id}-vtx"><input semantic="POSITION" source="#${id}-pos"/></vertices>
${triangles}
      </mesh>
    </geometry>
  </library_geometries>
  <library_visual_scenes>
    <visual_scene id="cena" name="cena">
      <node id="${id}" name="${xml(b.name)}" type="NODE">
        <instance_geometry url="#${id}-geo"><bind_material><technique_common>${binds}</technique_common></bind_material></instance_geometry>
      </node>
    </visual_scene>
  </library_visual_scenes>
  <scene><instance_visual_scene url="#cena"/></scene>
</COLLADA>
`
  return [{ path: `${b.slug}.dae`, data: enc(doc) }, ...tex.files]
}
