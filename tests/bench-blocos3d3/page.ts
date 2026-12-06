// Página cega do bench do Blocos 3D 3.0: o dono gira os modelos de cada objeto
// sem saber de que motor vieram (letras sorteadas por objeto) e escolhe.
// A chave letra → motor fica em out/chave.json, FORA da pasta da página.
//
// Os GLB da página são os "leves" com textura reduzida (cor 1024 px, mapas
// 512 px), para abrir no celular. Medidas e triângulos vêm do stats.json.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { readGlb } from '@/lib/blocos3d3/mesh/glb-read'
import { writeGlb } from '@/lib/blocos3d3/mesh/glb-write'
import { gltfToZUp } from '@/lib/blocos3d3/mesh/transform'
import type { BlockTexture } from '@/lib/blocos3d3/mesh/types'

interface PageObject { id: string; rotulo: string; vistas: string[]; creditos: string[] }
interface PageModel { letter: string; file: string; dims: number[]; tri: number }

function seeded(seed: string): () => number {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return () => {
    h = (h + 0x6d2b79f5) | 0
    let t = Math.imul(h ^ (h >>> 15), 1 | h)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

async function shrink(t: BlockTexture | undefined, px: number): Promise<BlockTexture | undefined> {
  if (!t) return undefined
  const buf = await sharp(t.bytes, { failOn: 'none' })
    .resize({ width: px, height: px, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 80, mozjpeg: true })
    .toBuffer()
  return { bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), mime: 'image/jpeg' }
}

async function pageGlb(src: Uint8Array): Promise<Uint8Array> {
  const mesh = readGlb(src)
  gltfToZUp(mesh)
  const materials = await Promise.all(mesh.materials.map(async m => ({
    ...m,
    baseColorTexture: await shrink(m.baseColorTexture, 1024),
    metallicRoughnessTexture: await shrink(m.metallicRoughnessTexture, 512),
    normalTexture: await shrink(m.normalTexture, 512),
  })))
  return writeGlb({ ...mesh, materials }, { name: 'bloco' })
}

export async function buildBlindPage(
  outDir: string,
  benchDir: string,
  objects: PageObject[],
  runs: { object: string; key: string }[],
): Promise<string> {
  const pageDir = join(outDir, 'pagina')
  rmSync(pageDir, { recursive: true, force: true })
  mkdirSync(join(pageDir, 'modelos'), { recursive: true })
  mkdirSync(join(pageDir, 'fotos'), { recursive: true })

  const key: Record<string, Record<string, string>> = {}
  const data: { id: string; rotulo: string; creditos: string[]; photos: string[]; models: PageModel[] }[] = []
  for (const o of objects) {
    const rnd = seeded('blocos3d3-bench-' + o.id)
    const mine = runs.filter(r => r.object === o.id && existsSync(join(outDir, o.id, r.key, 'lite.glb')))
      .map(r => ({ r, k: rnd() }))
      .sort((a, b) => a.k - b.k)
      .map(x => x.r)
    key[o.id] = {}
    const models: PageModel[] = []
    for (const [i, r] of mine.entries()) {
      const letter = String.fromCharCode(65 + i)
      key[o.id][letter] = r.key
      const glb = await pageGlb(new Uint8Array(readFileSync(join(outDir, o.id, r.key, 'lite.glb'))))
      // O host da página não serve .glb: o binário vai em base64 num .json e
      // a página decodifica antes do GLTFLoader.parse.
      const file = `modelos/${o.id}-${letter}.json`
      writeFileSync(join(pageDir, file), JSON.stringify({ glb: Buffer.from(glb).toString('base64') }))
      const s = JSON.parse(readFileSync(join(outDir, o.id, r.key, 'stats.json'), 'utf8'))
      models.push({
        letter, file,
        dims: [s.dims.width, s.dims.depth, s.dims.height].map((v: number) => Math.round(v * 100)),
        tri: s.liteTriangles,
      })
    }
    const photos: string[] = []
    for (const [i, v] of o.vistas.entries()) {
      const file = `fotos/${o.id}-${i}.jpg`
      await sharp(join(benchDir, v)).resize({ width: 900, height: 900, fit: 'inside' }).jpeg({ quality: 82 }).toFile(join(pageDir, file))
      photos.push(file)
    }
    data.push({ id: o.id, rotulo: o.rotulo, creditos: o.creditos, photos, models })
  }
  writeFileSync(join(outDir, 'chave.json'), JSON.stringify(key, null, 2))
  const tpl = readFileSync(fileURLToPath(new URL('./page.html', import.meta.url)), 'utf8')
  // "<" vira o escape de unicode do JSON: nenhum texto fecha o <script>.
  const lt = String.fromCharCode(92) + 'u003c'
  writeFileSync(join(pageDir, 'index.html'), tpl.replace('/*DATA*/[]', () => JSON.stringify(data).replace(/</g, lt)))
  return `${pageDir} · ${data.reduce((s, d) => s + d.models.length, 0)} modelos`
}
