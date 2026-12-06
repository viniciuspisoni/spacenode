// Diferenciais por plano: assentos da Equipe, link do cliente com senha e cota
// por membro. Trava a escada Essence < Pro < Studio e a senha do link público.

import { beforeAll, describe, expect, it } from 'vitest'
import { getSeatLimit, hasClientLinkControls, hasMemberQuotas } from '@/lib/plans'
import {
  hasPackAccess, hashPackPassword, isValidPackValidity, packAccessValue, verifyPackPassword,
} from '@/lib/packs/access'

describe('assentos da Equipe', () => {
  it('Pro tem 2 e Studio tem 5; o resto é só o dono', () => {
    expect(getSeatLimit('pro')).toBe(2)
    expect(getSeatLimit('studio')).toBe(5)
    for (const id of ['free', 'starter', 'essence', 'office', null, undefined, 'qualquer-coisa']) {
      expect(getSeatLimit(id)).toBe(1)
    }
  })
})

describe('gates por plano', () => {
  it('link do cliente com senha: Pro em diante', () => {
    expect(hasClientLinkControls('essence')).toBe(false)
    expect(hasClientLinkControls('free')).toBe(false)
    expect(hasClientLinkControls('pro')).toBe(true)
    expect(hasClientLinkControls('studio')).toBe(true)
  })

  it('cota por membro: só Studio (Office legado mantém)', () => {
    expect(hasMemberQuotas('pro')).toBe(false)
    expect(hasMemberQuotas('essence')).toBe(false)
    expect(hasMemberQuotas('studio')).toBe(true)
    expect(hasMemberQuotas('office')).toBe(true)
  })
})

describe('senha do link público', () => {
  beforeAll(() => { process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-secret' })

  it('hash confere a senha certa e recusa a errada; salt diferente a cada hash', () => {
    const a = hashPackPassword('casa-do-joao')
    const b = hashPackPassword('casa-do-joao')
    expect(a).not.toBe(b)
    expect(verifyPackPassword('casa-do-joao', a)).toBe(true)
    expect(verifyPackPassword('casa-do-joaO', a)).toBe(false)
    expect(verifyPackPassword('x', 'formato-quebrado')).toBe(false)
  })

  it('o cookie vale só pro pack e pro hash atual', () => {
    const hash = hashPackPassword('segredo')
    const cookie = packAccessValue('pack-1', hash)
    expect(hasPackAccess('pack-1', hash, cookie)).toBe(true)
    expect(hasPackAccess('pack-2', hash, cookie)).toBe(false)
    expect(hasPackAccess('pack-1', hashPackPassword('segredo'), cookie)).toBe(false)
    expect(hasPackAccess('pack-1', hash, undefined)).toBe(false)
    expect(hasPackAccess('pack-1', hash, 'curto')).toBe(false)
  })

  it('validade só aceita 7, 30 ou 90 dias', () => {
    expect(isValidPackValidity(7)).toBe(true)
    expect(isValidPackValidity(30)).toBe(true)
    expect(isValidPackValidity(90)).toBe(true)
    expect(isValidPackValidity(15)).toBe(false)
    expect(isValidPackValidity('30')).toBe(false)
  })
})
