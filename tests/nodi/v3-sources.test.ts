// A cópia da imagem de partida tem de cair EXATAMENTE onde as rotas do 3.0
// confiam: a key do Ampliar passa no validador do upload direto que a
// /api/upscale3 usa, e o print do Renderizar vai para render3-source.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const mock = vi.hoisted(() => ({
  fetchBytes: vi.fn(),
  normalize: vi.fn(),
  uploadToStorage: vi.fn(),
}))
vi.mock('@/lib/storage/fetch', () => ({ fetchStorageBytes: mock.fetchBytes }))
vi.mock('@/lib/storage/normalize-image', () => ({ normalizeSourceImage: mock.normalize }))
vi.mock('@/lib/ai/image-provider', () => ({ uploadToStorage: mock.uploadToStorage }))

import { stageRender3Source, stageUpscale3Source } from '@/lib/nodi/v3/sources'
import { DIRECT_UPLOAD_AREAS, isValidDirectUploadKey } from '@/lib/storage/direct-upload'
import { RENDER3_SOURCE_AREA } from '@/lib/render3/config'

afterEach(() => vi.clearAllMocks())

describe('stageUpscale3Source', () => {
  it('grava na área upscale-source com uma key que a /api/upscale3 aceita', async () => {
    mock.fetchBytes.mockResolvedValue({ buffer: Buffer.from('origem'), contentType: 'image/png' })
    mock.normalize.mockResolvedValue({ buffer: Buffer.from('normalizada'), mime: 'image/png', width: 2048, height: 1152, transforms: [] })
    const upload = vi.fn().mockResolvedValue({ error: null })
    const from = vi.fn(() => ({ upload }))
    const admin = { storage: { from } } as unknown as SupabaseClient

    const key = await stageUpscale3Source(admin, 'user-1', 'https://test.supabase.co/resultado.png')

    const area = DIRECT_UPLOAD_AREAS['upscale-source']
    expect(isValidDirectUploadKey(area, 'user-1', {}, key)).toBe(true)
    expect(from).toHaveBeenCalledWith(area.bucket)
    expect(upload).toHaveBeenCalledWith(key, Buffer.from('normalizada'), { contentType: 'image/png', upsert: false })
    // teto de bytes da área: não recomprime o que já cabe em 15 MB
    expect(mock.normalize).toHaveBeenCalledWith(Buffer.from('origem'), { maxBytes: area.maxBytes })
  })

  it('erro do Storage vira exceção (o executor avisa que nada foi cobrado)', async () => {
    mock.fetchBytes.mockResolvedValue({ buffer: Buffer.from('origem'), contentType: 'image/jpeg' })
    mock.normalize.mockResolvedValue({ buffer: Buffer.from('n'), mime: 'image/jpeg', width: 10, height: 10, transforms: [] })
    const admin = { storage: { from: () => ({ upload: async () => ({ error: { message: 'cheio' } }) }) } } as unknown as SupabaseClient
    await expect(stageUpscale3Source(admin, 'user-1', 'https://test.supabase.co/r.jpg')).rejects.toThrow('cheio')
  })
})

describe('stageRender3Source', () => {
  it('normaliza e hospeda o print na área que a /api/render3 aceita', async () => {
    mock.fetchBytes.mockResolvedValue({ buffer: Buffer.from('print'), contentType: 'image/jpeg' })
    mock.normalize.mockResolvedValue({ buffer: Buffer.from('print-n'), mime: 'image/jpeg', width: 1920, height: 1080, transforms: ['icc-srgb'] })
    mock.uploadToStorage.mockResolvedValue('https://test.supabase.co/storage/v1/object/public/space-mestres/user-1/render3-source/1-abc.jpg')

    const url = await stageRender3Source('user-1', 'https://test.supabase.co/print.jpg')

    expect(mock.uploadToStorage).toHaveBeenCalledWith(Buffer.from('print-n'), 'image/jpeg', 'user-1', RENDER3_SOURCE_AREA)
    expect(url).toContain('/user-1/render3-source/')
  })
})
