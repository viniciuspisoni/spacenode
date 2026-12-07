// Renderizar 3.0 — acesso no lançamento (07/12/2026): só a chave RENDER3_ENABLED.

import { afterEach, describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { canUseRender3 } from '@/lib/render3/access'

// O acesso não consulta mais o banco (saiu o portão de equipe interna).
const admin = {} as SupabaseClient
const prev = process.env.RENDER3_ENABLED

afterEach(() => {
  if (prev === undefined) delete process.env.RENDER3_ENABLED
  else process.env.RENDER3_ENABLED = prev
})

describe('acesso ao Renderizar 3.0', () => {
  it('chave ligada: qualquer usuário logado entra, sem ser da equipe', async () => {
    process.env.RENDER3_ENABLED = '1'
    expect(await canUseRender3(admin, { id: 'u1', email: 'cliente@exemplo.com' })).toBe(true)
  })

  it('chave ligada: sem login não entra', async () => {
    process.env.RENDER3_ENABLED = '1'
    expect(await canUseRender3(admin, null)).toBe(false)
    expect(await canUseRender3(admin, { id: '' })).toBe(false)
  })

  it('chave desligada ou com outro valor: ninguém entra', async () => {
    for (const v of [undefined, '0', 'true', '']) {
      if (v === undefined) delete process.env.RENDER3_ENABLED
      else process.env.RENDER3_ENABLED = v
      expect(await canUseRender3(admin, { id: 'u1' })).toBe(false)
    }
  })
})
