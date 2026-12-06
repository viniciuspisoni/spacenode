// Planta Humanizada 3.0 · acesso. SERVER-ONLY.
//
// Isolada atrás de flag até a avaliação cega escolher o motor padrão. Dois
// portões, os dois obrigatórios (mesmo desenho do Renderizar 3.0):
//   1. PLANTA3_ENABLED=1 — flag privada de servidor, desligada por padrão.
//   2. equipe interna (INTERNAL_STAFF_EMAILS ou profiles.role admin/support/owner).
// Checado na página /app/planta-3 E no ramo 3.0 de /api/apresentar/humanized-plan
// antes de upload, débito ou qualquer chamada paga. Sem os dois, a rota segue
// servindo só a Planta 2.x (site e plugin do SketchUp), como antes.

import type { SupabaseClient } from '@supabase/supabase-js'
import { isInternalStaff } from '@/lib/auth/privileged'

export function planta3FlagOn(): boolean {
  return process.env.PLANTA3_ENABLED === '1'
}

export async function canUsePlanta3(
  admin: SupabaseClient,
  user: { id: string; email?: string | null } | null | undefined,
): Promise<boolean> {
  if (!planta3FlagOn() || !user?.id) return false
  return isInternalStaff(admin, user)
}
