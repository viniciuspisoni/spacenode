// Renderizar 3.0 · "Ampliar 4K / 8K" no resultado dos motores só 2K.
// Lógica pura e a leitura do render no servidor (sem rede, sem custo).

import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { RENDER3_ENGINES, RENDER3_ENGINE_ORDER } from '@/lib/render3/config'
import { UPSCALE3_TARGETS, factorForTarget, resolutionTag, resultDims } from '@/lib/upscale3/scale'
import { isRenderId, loadRenderSource, sniffImageMime } from '@/lib/upscale3/render-source'

describe('quais motores mostram o botão', () => {
  it('só os que não geram 4K nativo: Rigel e Sirius', () => {
    const only2k = RENDER3_ENGINE_ORDER.filter(id => !RENDER3_ENGINES[id].uhd)
    expect(only2k.sort()).toEqual(['rigel', 'sirius'])
  })
})

describe('escala para cada alvo', () => {
  it('render 2K horizontal: 4K = 2× e 8K = 4×', () => {
    for (const d of [{ width: 2048, height: 1152 }, { width: 2048, height: 954 }, { width: 2048, height: 1344 }]) {
      expect(factorForTarget(d, '4K')).toBe(2)
      expect(factorForTarget(d, '8K')).toBe(4)
      expect(resolutionTag(resultDims(d, 2))).toBe('4K')
      expect(resolutionTag(resultDims(d, 4))).toBe('8K')
    }
  })

  it('retrato pequeno do Rigel (1280×1600): 4K pelo 4×, 8K não chega e some', () => {
    const d = { width: 1280, height: 1600 }
    expect(factorForTarget(d, '4K')).toBe(4)
    expect(resultDims(d, 4)).toEqual({ width: 5120, height: 6400 })
    expect(factorForTarget(d, '8K')).toBeNull()
  })

  it('retrato de 2K: o 4× reduz a 2048 px antes e sai 8K', () => {
    const d = { width: 1856, height: 2320 }
    expect(factorForTarget(d, '4K')).toBe(2)
    expect(factorForTarget(d, '8K')).toBe(4)
    expect(resultDims(d, 4)).toEqual({ width: 6552, height: 8192 })
  })

  it('imagem que já é 4K: só o 8K; grande demais: nenhum', () => {
    expect(factorForTarget({ width: 3840, height: 2160 }, '4K')).toBeNull()
    expect(factorForTarget({ width: 3840, height: 2160 }, '8K')).toBe(2)
    for (const t of UPSCALE3_TARGETS) expect(factorForTarget({ width: 5000, height: 3000 }, t)).toBeNull()
  })

  it('o alvo prometido é sempre o que sai', () => {
    for (let w = 200; w <= 4096; w += 97) {
      for (let h = 200; h <= 4096; h += 131) {
        for (const t of UPSCALE3_TARGETS) {
          const f = factorForTarget({ width: w, height: h }, t)
          if (f) expect(resolutionTag(resultDims({ width: w, height: h }, f))).toBe(t)
        }
      }
    }
  })
})

// ── Leitura do render no servidor ───────────────────────────────────────────

const RID = '3f2b8c1e-9a4d-4e6f-8b2a-1c0d9e8f7a6b'

function fakeAdmin(row: { output_url: string } | null) {
  const eqs: [string, unknown][] = []
  const tables: string[] = []
  const builder = {
    select: () => builder,
    eq: (col: string, val: unknown) => { eqs.push([col, val]); return builder },
    maybeSingle: async () => ({ data: row, error: null }),
  }
  return { admin: { from: (t: string) => { tables.push(t); return builder } } as never, eqs, tables }
}

describe('render de origem', () => {
  it('id que não é UUID nem chega ao banco', async () => {
    const noDb = new Proxy({}, { get: () => { throw new Error('não devia consultar') } }) as never
    const r = await loadRenderSource(noDb, 'u1', "x' or 1=1 --")
    expect(r).toMatchObject({ ok: false, status: 400 })
    expect(isRenderId(RID)).toBe(true)
    expect(isRenderId('abc')).toBe(false)
  })

  it('só render do próprio usuário e concluído', async () => {
    const { admin, eqs, tables } = fakeAdmin(null)
    const r = await loadRenderSource(admin, 'u1', RID, async () => { throw new Error('não devia baixar') })
    expect(r).toMatchObject({ ok: false, status: 404 })
    expect(tables).toEqual(['renders'])
    expect(eqs).toEqual([['id', RID], ['user_id', 'u1'], ['status', 'completed']])
  })

  it('baixa a saída gravada e reconhece o formato pelos bytes', async () => {
    const png = await sharp({ create: { width: 8, height: 4, channels: 3, background: '#808080' } }).png().toBuffer()
    const { admin } = fakeAdmin({ output_url: 'https://exemplo.supabase.co/storage/v1/object/public/renders/u1/a.png' })
    let asked = ''
    const r = await loadRenderSource(admin, 'u1', RID, async url => { asked = url; return { buffer: png, contentType: 'application/octet-stream' } })
    expect(asked).toContain('/renders/u1/a.png')
    expect(r).toMatchObject({ ok: true, mime: 'image/png', name: `render-${RID}.png` })
  })

  it('falha no download ou arquivo que não é imagem: 502, sem cobrar', async () => {
    const { admin } = fakeAdmin({ output_url: 'https://exemplo.supabase.co/x.png' })
    expect(await loadRenderSource(admin, 'u1', RID, async () => { throw new Error('403') })).toMatchObject({ ok: false, status: 502 })
    expect(await loadRenderSource(admin, 'u1', RID, async () => ({ buffer: Buffer.from('<html>'), contentType: 'image/png' })))
      .toMatchObject({ ok: false, status: 502 })
  })

  it('formatos pelos bytes', async () => {
    const jpg = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } }).jpeg().toBuffer()
    const webp = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } }).webp().toBuffer()
    expect(sniffImageMime(jpg)).toBe('image/jpeg')
    expect(sniffImageMime(webp)).toBe('image/webp')
    expect(sniffImageMime(Buffer.from('GIF89a'))).toBeNull()
  })
})
