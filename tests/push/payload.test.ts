// Web Push · o conteúdo do aviso: textos, destino do clique e a regra de
// "trabalho demorado" do Ampliar. Lógica pura.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  AMPLIAR_PATH, ANIMAR_PATH, APP_PATH_RE, HISTORY_PATH,
  historyItemPath, isLongUpscale, safeAppPath,
  upscaleFailedPush, upscaleReadyPush, videoFailedPush, videoReadyPush,
} from '@/lib/push/payload'

const RENDER = '3f2b8c1e-9a4d-4e6b-8f21-6c0d9e7a5b13'
const JOB = '0b9e3f6a-1c2d-4e5f-8a7b-9c0d1e2f3a4b'
const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v))

describe('destino do clique', () => {
  it('Histórico com o item aberto quando há render', () => {
    expect(historyItemPath(RENDER)).toBe(`${HISTORY_PATH}?item=${RENDER}`)
    expect(historyItemPath(null)).toBe(HISTORY_PATH)
    expect(historyItemPath('não-é-uuid')).toBe(HISTORY_PATH)
  })

  it('só aceita caminhos do próprio app', () => {
    for (const ok of ['/app', '/app/history', `/app/history?item=${RENDER}`, '/app/video', '/app/ampliar-3']) {
      expect(safeAppPath(ok)).toBe(ok)
    }
    for (const bad of [
      'https://evil.example/app', '//evil.example/app', '/app//evil.example', '/login', '/apps',
      'javascript:alert(1)', '/app/<script>', '/app/history?item=x"y', '', null, 42, undefined,
    ]) {
      expect(safeAppPath(bad)).toBe(HISTORY_PATH)
    }
  })

  it('o service worker usa a MESMA regra (public/sw.js)', () => {
    const sw = readFileSync(join(__dirname, '..', '..', 'public', 'sw.js'), 'utf8')
    expect(sw).toContain(`const APP_PATH_RE = /${APP_PATH_RE.source}/`)
    expect(sw).toContain(`const HISTORY_PATH = '${HISTORY_PATH}'`)
  })
})

describe('Animar', () => {
  it('pronto abre o vídeo no Histórico', () => {
    const p = videoReadyPush({ id: JOB, render_id: RENDER })
    expect(p).toEqual({
      v: 1,
      title: 'Seu vídeo ficou pronto',
      body: 'Já está no Histórico, pronto para ver e baixar.',
      url: `/app/history?item=${RENDER}`,
      tag: `video-${JOB}`,
    })
  })

  it('falha avisa o estorno e leva de volta ao Animar, com a mesma tag do job', () => {
    const p = videoFailedPush({ id: JOB })
    expect(p.url).toBe(ANIMAR_PATH)
    expect(p.body).toMatch(/nodes voltaram/)
    expect(p.tag).toBe(videoReadyPush({ id: JOB, render_id: null }).tag)
  })
})

describe('Ampliar 3.0', () => {
  it('só avisa saída em 4K ou 8K', () => {
    expect(isLongUpscale({ width: 2048, height: 1152 })).toBe(false)
    expect(isLongUpscale({ width: 3072, height: 2048 })).toBe(false)
    expect(isLongUpscale({ width: 3840, height: 2160 })).toBe(true)
    expect(isLongUpscale({ width: 4608, height: 8192 })).toBe(true)
  })

  it('pronto mostra as medidas em pt-BR e abre o item', () => {
    const p = upscaleReadyPush({ renderId: RENDER, width: 8192, height: 4608 })
    expect(p.title).toBe('Sua imagem ampliada ficou pronta')
    expect(p.body).toBe('8.192 × 4.608 px · 8K. Já está no Histórico, pronta para baixar.')
    expect(p.url).toBe(`/app/history?item=${RENDER}`)
    expect(p.tag).toBe(`ampliar-${RENDER}`)
  })

  it('falha diz quantos nodes voltaram e leva ao Ampliar', () => {
    expect(upscaleFailedPush(10).body).toBe('Seus 10 nodes foram devolvidos. Dá para tentar de novo no Ampliar.')
    expect(upscaleFailedPush(0).body).toBe('Dá para tentar de novo no Ampliar.')
    expect(upscaleFailedPush(10).url).toBe(AMPLIAR_PATH)
  })
})

describe('formato', () => {
  it('todo aviso é pequeno, versionado e sem dado do projeto', () => {
    const all = [
      videoReadyPush({ id: JOB, render_id: RENDER }),
      videoFailedPush({ id: JOB }),
      upscaleReadyPush({ renderId: RENDER, width: 8192, height: 8192 }),
      upscaleFailedPush(10),
    ]
    for (const p of all) {
      expect(p.v).toBe(1)
      expect(safeAppPath(p.url)).toBe(p.url)
      // Teto prático dos serviços de push é ~4 KB DEPOIS de cifrar.
      expect(bytes(p)).toBeLessThan(600)
      expect(Object.keys(p).sort()).toEqual(['body', 'tag', 'title', 'url', 'v'])
    }
  })
})
