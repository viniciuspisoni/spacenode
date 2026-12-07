import { describe, expect, it } from 'vitest'
import { ONBOARDING_PATHS } from '@/lib/onboarding'
import {
  RENDER3_GUIDE_ACTIVE, RENDER3_GUIDE_STEPS, render3GuideCopy, render3GuidePhase, shouldOpenRender3Guide,
  type Render3GuidePhase,
} from '@/lib/onboarding/render3-guide'

const idle = { preparing: false, ready: false, loading: false, hasOutput: false }

describe('guia da primeira imagem no Renderizar 3.0', () => {
  it('a fase acompanha a tela', () => {
    expect(render3GuidePhase(idle)).toBe('upload')
    expect(render3GuidePhase({ ...idle, preparing: true })).toBe('reading')
    expect(render3GuidePhase({ ...idle, ready: true })).toBe('configure')
    expect(render3GuidePhase({ ...idle, ready: true, loading: true })).toBe('generating')
    expect(render3GuidePhase({ ...idle, ready: true, hasOutput: true })).toBe('done')
    // "Renderizar de novo" com um resultado na tela volta a gerar
    expect(render3GuidePhase({ ...idle, ready: true, hasOutput: true, loading: true })).toBe('generating')
  })

  it('quatro passos em ordem, um aceso por fase', () => {
    expect(RENDER3_GUIDE_STEPS).toEqual(['Imagem', 'Ajustes', 'Renderizar', 'Conferir'])
    const order: Render3GuidePhase[] = ['upload', 'reading', 'configure', 'generating', 'done']
    const active = order.map(p => RENDER3_GUIDE_ACTIVE[p])
    expect(active).toEqual([1, 1, 2, 3, 4])
  })

  it('abre pelo Como usar e pelo #guia; sozinho só na primeira visita não dispensada', () => {
    const base = { source: null, hash: '', firstRender: false, dismissed: false }
    expect(shouldOpenRender3Guide({ ...base, source: 'model' })).toBe(true)
    expect(shouldOpenRender3Guide({ ...base, source: 'photo', dismissed: true })).toBe(true)
    expect(shouldOpenRender3Guide({ ...base, hash: '#guia', dismissed: true })).toBe(true)
    expect(shouldOpenRender3Guide({ ...base, firstRender: true })).toBe(true)
    expect(shouldOpenRender3Guide({ ...base, firstRender: true, dismissed: true })).toBe(false)
    expect(shouldOpenRender3Guide(base)).toBe(false)
  })

  it('o texto do passo da imagem segue o caminho escolhido no Como usar', () => {
    expect(render3GuideCopy('upload', 'model').title).toMatch(/modelo/)
    expect(render3GuideCopy('upload', 'photo').title).toMatch(/foto/)
    expect(render3GuideCopy('upload', 'model').checklist).toEqual(ONBOARDING_PATHS.model.checklist)
    expect(render3GuideCopy('upload', null).checklist).toBeUndefined()
    for (const s of ['model', 'photo', null] as const) expect(render3GuideCopy('upload', s).text).toMatch(/não gasta nodes/)
    expect(render3GuideCopy('configure', 'model').checklist).toBeUndefined()
  })

  it('promete estorno só onde a rota devolve os nodes', () => {
    expect(render3GuideCopy('generating', null).text).toMatch(/nodes voltam/)
  })
})
