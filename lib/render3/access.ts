// Renderizar 3.0 · acesso. SERVER-ONLY.
//
// Fica escondido até o lançamento do 3.0 (a LP em /3 só vai ao ar junto).
// Dois portões, os dois obrigatórios:
//   1. RENDER3_ENABLED=1 — flag privada de servidor, desligada por padrão.
//   2. equipe interna (INTERNAL_STAFF_EMAILS ou profiles.role admin/support/owner).
// Checado na página E em toda rota /api/render3/* antes de upload, débito ou
// qualquer chamada paga.

import type { SupabaseClient } from '@supabase/supabase-js'
import { isInternalStaff } from '@/lib/auth/privileged'

export function render3FlagOn(): boolean {
  return process.env.RENDER3_ENABLED === '1'
}

export async function canUseRender3(
  admin: SupabaseClient,
  user: { id: string; email?: string | null } | null | undefined,
): Promise<boolean> {
  if (!render3FlagOn() || !user?.id) return false
  return isInternalStaff(admin, user)
}
