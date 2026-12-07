// Regras dos campos da Identidade (lib/spaces/identity-form) — o mesmo código
// roda no editor e na rota PUT /api/users/me/identity.

import { describe, expect, it } from 'vitest'
import {
  IDENTITY_LIMITS, cleanText, normalizeHex, normalizeIdentityText, parseSocialLink,
} from '@/lib/spaces/identity-form'
import { hasWhiteLabel } from '@/lib/plans'

const base = { name: 'Studio X', subtitle: '', email: '', social: '', footer: '' }

describe('parseSocialLink', () => {
  it('@perfil vira link do Instagram', () => {
    expect(parseSocialLink('@studio.x')).toEqual({ label: '@studio.x', href: 'https://instagram.com/studio.x' })
  })

  it('instagram.com/perfil (com ou sem https/www) vira @perfil', () => {
    for (const v of ['instagram.com/studio_x', 'https://www.instagram.com/studio_x/', 'http://instagram.com/studio_x?igsh=abc']) {
      expect(parseSocialLink(v)).toEqual({ label: '@studio_x', href: 'https://instagram.com/studio_x' })
    }
  })

  it('site sem https ganha https', () => {
    expect(parseSocialLink('escritorio.com.br')).toEqual({ label: 'escritorio.com.br', href: 'https://escritorio.com.br/' })
    expect(parseSocialLink('http://www.escritorio.com/portfolio/')?.href).toBe('https://www.escritorio.com/portfolio/')
    expect(parseSocialLink('http://www.escritorio.com/portfolio/')?.label).toBe('escritorio.com/portfolio')
  })

  it('recusa o que não é link', () => {
    for (const v of ['meu escritório', 'javascript:alert(1)', '@ espaço', 'localhost', 'ftp://x.com', 'instagram.com/']) {
      expect(parseSocialLink(v)).toBeNull()
    }
    expect(parseSocialLink('')).toBeNull()
    expect(parseSocialLink(null)).toBeNull()
  })
})

describe('normalizeHex', () => {
  it('aceita #RGB e #RRGGBB, devolve minúsculo', () => {
    expect(normalizeHex('#2A4877')).toBe('#2a4877')
    expect(normalizeHex('2a4877')).toBe('#2a4877')
    expect(normalizeHex('#abc')).toBe('#aabbcc')
  })
  it('recusa o resto', () => {
    expect(normalizeHex('#12345')).toBeNull()
    expect(normalizeHex('azul')).toBeNull()
    expect(normalizeHex('')).toBeNull()
  })
})

describe('normalizeIdentityText', () => {
  it('limpa espaços e transforma opcional vazio em null', () => {
    const { values, errors } = normalizeIdentityText({ ...base, name: '  Studio   X ', subtitle: '   ', footer: ' a  b ' })
    expect(errors).toEqual({})
    expect(values).toEqual({ name: 'Studio X', subtitle: null, email_contact: null, social_link: null, footer_message: 'a b' })
  })

  it('nome é obrigatório e tem limite', () => {
    expect(normalizeIdentityText({ ...base, name: '   ' }).errors.name).toBeTruthy()
    expect(normalizeIdentityText({ ...base, name: 'x'.repeat(IDENTITY_LIMITS.name + 1) }).errors.name).toBeTruthy()
  })

  it('e-mail inválido é erro; válido vai minúsculo', () => {
    expect(normalizeIdentityText({ ...base, email: 'contato@' }).errors.email).toBeTruthy()
    expect(normalizeIdentityText({ ...base, email: ' Contato@Studio.com ' }).values.email_contact).toBe('contato@studio.com')
  })

  it('social é gravado como @perfil ou https', () => {
    expect(normalizeIdentityText({ ...base, social: 'instagram.com/studio' }).values.social_link).toBe('https://instagram.com/studio')
    expect(normalizeIdentityText({ ...base, social: '@studio' }).values.social_link).toBe('@studio')
    expect(normalizeIdentityText({ ...base, social: 'studio.com.br' }).values.social_link).toBe('https://studio.com.br/')
    expect(normalizeIdentityText({ ...base, social: 'meu perfil' }).errors.social).toBeTruthy()
  })

  it('cleanText junta espaços', () => {
    expect(cleanText(' a \n b ')).toBe('a b')
  })
})

describe('hasWhiteLabel', () => {
  it('Pro em diante', () => {
    expect(['pro', 'studio', 'office'].map(hasWhiteLabel)).toEqual([true, true, true])
    expect(['free', 'starter', 'essence', null, undefined].map(hasWhiteLabel)).toEqual([false, false, false, false, false])
  })
})
