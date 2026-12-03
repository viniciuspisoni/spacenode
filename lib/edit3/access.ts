// Editar 3.0 · acesso. SERVER-ONLY.
//
// Escondido até o lançamento do 3.0, como o Renderizar 3.0. Dois portões, os
// dois obrigatórios:
//   1. EDIT3_ENABLED=1 — flag privada de servidor, desligada por padrão.
//   2. equipe interna (INTERNAL_STAFF_EMAILS ou profiles.role admin/support/owner).
// Checado na página E em toda rota /api/edit3/* antes de upload, débito ou
// qualquer chamada paga.

import type { SupabaseClient } from '@supabase/supabase-js'
import { isInternalStaff } from '@/lib/auth/privileged'

export function edit3FlagOn(): boolean {
  return process.env.EDIT3_ENABLED === '1'
}

export async function canUseEdit3(
  admin: SupabaseClient,
  user: { id: string; email?: string | null } | null | undefined,
): Promise<boolean> {
  if (!edit3FlagOn() || !user?.id) return false
  return isInternalStaff(admin, user)
}
