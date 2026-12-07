import { describe, expect, it } from 'vitest'
import { ONBOARDING_PATHS, canOfferAfterValue, canOfferForContinuation, onboardingHref, renderOnboardingSource } from '@/lib/onboarding'

describe('onboarding até primeiro valor', () => {
  it('encaminha imagens de modelo e fotos ao Renderizar 3.0 com o guia da primeira imagem', () => {
    for (const source of ['model', 'photo'] as const) {
      const url = new URL(onboardingHref(source, true), 'https://spacenode.app')
      expect(url.pathname).toBe('/app/renderizar-3')
      expect(url.searchParams.get('onboarding')).toBe(source)
      expect(renderOnboardingSource(url.searchParams.get('onboarding'))).toBe(source)
    }
  })
  it('sem o Renderizar 3.0 no ar, volta ao clássico com o guia aberto', () => {
    for (const source of ['model', 'photo'] as const) {
      const url = new URL(onboardingHref(source, false), 'https://spacenode.app')
      expect(url.pathname).toBe('/app/generate')
      expect(url.hash).toBe('#guia')
      expect(url.searchParams.get('onboarding')).toBe(source)
    }
  })
  it('encaminha um render já existente ao Editar, com ou sem o 3.0', () => {
    expect(onboardingHref('render', true)).toBe('/app/editar?onboarding=1')
    expect(onboardingHref('render', false)).toBe('/app/editar?onboarding=1')
  })
  it('o 3.0 só abre o guia para modelo ou foto', () => {
    for (const v of ['render', '1', '', null, undefined, 'MODEL']) expect(renderOnboardingSource(v)).toBeNull()
    expect(Object.keys(ONBOARDING_PATHS)).toEqual(['model', 'render', 'photo'])
  })
  it('não confunde conclusão ou silêncio com primeiro valor', () => {
    expect(canOfferAfterValue(true, null)).toBe(false)
    expect(canOfferAfterValue(true, false)).toBe(false)
    expect(canOfferAfterValue(true, true)).toBe(true)
  })
  it('não oferece nova assinatura a um pagante ou membro de equipe', () => {
    expect(canOfferAfterValue(false, true)).toBe(false)
  })
  it('convida após utilidade sem exigir uma segunda resposta e respeita uso pontual', () => {
    expect(canOfferForContinuation(true, true, 'recurring')).toBe(true)
    for (const need of [null, 'unknown'] as const) expect(canOfferForContinuation(true, true, need)).toBe(true)
    expect(canOfferForContinuation(true, true, 'one_project')).toBe(false)
    expect(canOfferForContinuation(false, true, 'recurring')).toBe(false)
    expect(canOfferForContinuation(true, null, 'recurring')).toBe(false)
    expect(canOfferForContinuation(true, false, 'recurring')).toBe(false)
  })
})
