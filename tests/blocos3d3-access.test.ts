// Blocos 3D 3.0 — acesso no lançamento (07/12/2026): só a chave BLOCOS3D3_ENABLED.

import { afterEach, describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { canUseBlocos3D3 } from '@/lib/blocos3d3/access'

// O acesso não consulta mais o banco (saiu o portão de equipe interna).
const admin = {} as SupabaseClient
const prev = process.env.BLOCOS3D3_ENABLED

afterEach(() => {
  if (prev === undefined) delete process.env.BLOCOS3D3_ENABLED
  else process.env.BLOCOS3D3_ENABLED = prev
})

describe('acesso ao Blocos 3D 3.0', () => {
  it('chave ligada: qualquer usuário logado entra, sem ser da equipe', async () => {
    process.env.BLOCOS3D3_ENABLED = '1'
    expect(await canUseBlocos3D3(admin, { id: 'u1', email: 'cliente@exemplo.com' })).toBe(true)
  })

  it('chave ligada: sem login não entra', async () => {
    process.env.BLOCOS3D3_ENABLED = '1'
    expect(await canUseBlocos3D3(admin, null)).toBe(false)
    expect(await canUseBlocos3D3(admin, { id: '' })).toBe(false)
  })

  it('chave desligada ou com outro valor: ninguém entra', async () => {
    for (const v of [undefined, '0', 'true', '']) {
      if (v === undefined) delete process.env.BLOCOS3D3_ENABLED
      else process.env.BLOCOS3D3_ENABLED = v
      expect(await canUseBlocos3D3(admin, { id: 'u1' })).toBe(false)
    }
  })
})
