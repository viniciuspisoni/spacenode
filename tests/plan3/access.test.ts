// Planta Humanizada 3.0 — acesso no lançamento (07/12/2026): a tela nova abre
// para qualquer conta logada com a chave PLANTA3_ENABLED; o ramo de motores da
// #417 (version=3 na rota clássica) continua só para a equipe.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const isInternalStaff = vi.hoisted(() => vi.fn())
vi.mock('@/lib/auth/privileged', () => ({ isInternalStaff }))

import { canUsePlan3 } from '@/lib/plan3/access'
import { canUsePlanta3 } from '@/lib/planta3/access'

const admin = {} as SupabaseClient
const prev = process.env.PLANTA3_ENABLED

afterEach(() => {
  if (prev === undefined) delete process.env.PLANTA3_ENABLED
  else process.env.PLANTA3_ENABLED = prev
  isInternalStaff.mockReset()
})

describe('acesso à Planta Humanizada 3.0', () => {
  it('chave ligada: qualquer usuário logado entra, sem ser da equipe', async () => {
    process.env.PLANTA3_ENABLED = '1'
    isInternalStaff.mockResolvedValue(false)
    expect(await canUsePlan3(admin, { id: 'u1', email: 'cliente@exemplo.com' })).toBe(true)
    expect(isInternalStaff).not.toHaveBeenCalled()
  })

  it('chave ligada: sem login não entra', async () => {
    process.env.PLANTA3_ENABLED = '1'
    expect(await canUsePlan3(admin, null)).toBe(false)
    expect(await canUsePlan3(admin, { id: '' })).toBe(false)
  })

  it('chave desligada ou com outro valor: ninguém entra', async () => {
    for (const v of [undefined, '0', 'true', '']) {
      if (v === undefined) delete process.env.PLANTA3_ENABLED
      else process.env.PLANTA3_ENABLED = v
      expect(await canUsePlan3(admin, { id: 'u1' })).toBe(false)
    }
  })

  it('o ramo de motores da rota clássica continua só para a equipe', async () => {
    process.env.PLANTA3_ENABLED = '1'
    isInternalStaff.mockResolvedValue(false)
    expect(await canUsePlanta3(admin, { id: 'u1', email: 'cliente@exemplo.com' })).toBe(false)
    isInternalStaff.mockResolvedValue(true)
    expect(await canUsePlanta3(admin, { id: 'u2', email: 'equipe@exemplo.com' })).toBe(true)
  })
})
