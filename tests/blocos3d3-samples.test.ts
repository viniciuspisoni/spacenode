// Blocos 3D 3.0 · bancada local do pós-processamento (grátis, sem chamada paga).
//
// Roda o pipeline inteiro (processBlock + todos os pacotes) sobre GLBs que já
// existem no disco: saídas de exemplo públicas dos motores no fal, ou saídas
// de um bench. Só roda com a pasta apontada:
//   BLOCOS3D3_SAMPLES=C:/caminho/dos/glbs npx vitest run tests/blocos3d3-samples.test.ts --reporter=verbose
// Grava em <pasta>/out/<nome>/ o GLB leve, o de render e os pacotes abertos.

import { describe, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { unzipSync } from 'fflate'
import { processBlock } from '@/lib/blocos3d3/process'
import { readGlb } from '@/lib/blocos3d3/mesh/glb-read'
import { gltfToZUp, bounds, dimsOf } from '@/lib/blocos3d3/mesh/transform'
import { buildPackage, type PackageKind } from '@/lib/blocos3d3/export/package'
import { colorParts, type RgbaImage } from '@/lib/blocos3d3/export/colors'
import { predefinedFor } from '@/lib/blocos3d3/categories'

const DIR = process.env.BLOCOS3D3_SAMPLES

describe.skipIf(!DIR)('Blocos 3D 3.0 · pipeline nos GLBs de exemplo', () => {
  const files = DIR ? fs.readdirSync(DIR).filter(f => f.endsWith('.glb')) : []
  for (const file of files) {
    it(file, async () => {
      const glb = new Uint8Array(fs.readFileSync(path.join(DIR!, file)))
      const name = path.basename(file, '.glb')
      const t0 = Date.now()
      const out = await processBlock({
        glb, name, engineMetric: name.startsWith('tripo-h3'),
        frontYawDeg: name.startsWith('tripo-h35') ? -90 : 0,
        estimatedDims: { width: 0.8, depth: 0.8, height: 0.8 },
      })
      const lite = readGlb(out.lite)
      gltfToZUp(lite)
      const images: (RgbaImage | null)[] = await Promise.all(lite.materials.map(async m => {
        if (!m.baseColorTexture) return null
        const { data, info } = await sharp(m.baseColorTexture.bytes).resize(256, 256, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
        return { width: info.width, height: info.height, data: new Uint8Array(data) }
      }))
      const parts = colorParts(lite, images)
      const block = {
        mesh: lite, name, slug: name, category: 'poltrona' as const, predefined: predefinedFor('poltrona'),
        dims: dimsOf(bounds(lite.positions)),
      }
      const dest = path.join(DIR!, 'out', name)
      fs.mkdirSync(dest, { recursive: true })
      fs.writeFileSync(path.join(dest, `${name}-leve.glb`), out.lite)
      fs.writeFileSync(path.join(dest, `${name}-render.glb`), out.detail)
      const sizes: string[] = []
      for (const kind of ['sketchup', 'bim', 'ifc', 'dxf', 'tudo'] as PackageKind[]) {
        const pkg = buildPackage(kind, { block, liteGlb: out.lite, detailGlb: out.detail, ifc: { parts } })
        fs.writeFileSync(path.join(dest, pkg.filename), pkg.data)
        sizes.push(`${kind} ${(pkg.data.byteLength / 1048576).toFixed(2)} MB`)
        if (pkg.filename.endsWith('.zip')) {
          const unz = unzipSync(pkg.data)
          const sub = path.join(dest, kind)
          for (const [p, d] of Object.entries(unz)) {
            fs.mkdirSync(path.dirname(path.join(sub, p)), { recursive: true })
            fs.writeFileSync(path.join(sub, p), d)
          }
        }
      }
      const d = out.dims
      console.log(
        `${name}: ${out.stats.sourceTriangles.toLocaleString()} → render ${out.stats.detailTriangles.toLocaleString()} / leve ${out.stats.liteTriangles.toLocaleString()} tri · ` +
        `${(d.width * 100).toFixed(1)}×${(d.depth * 100).toFixed(1)}×${(d.height * 100).toFixed(1)} cm (${out.stats.dimsSource}) · giro ${out.stats.rotatedDeg}° · ` +
        `leve ${(out.stats.liteBytes / 1048576).toFixed(2)} MB · render ${(out.stats.detailBytes / 1048576).toFixed(2)} MB · ` +
        `${parts.palette.length} cores · processo ${out.stats.ms} ms · total ${Date.now() - t0} ms\n   ${sizes.join(' · ')}`,
      )
    }, 240_000)
  }
})
