// Planta Humanizada 3.0 · acesso. SERVER-ONLY.
//
// Interna até o dono aprovar o motor no bench (docs/SPACENODE-3.0-PLANTA.md).
// Dois portões, os dois obrigatórios, como o Renderizar 3.0 nasceu:
//   1. PLAN3_ENABLED=1 — flag privada de servidor, desligada por padrão.
//   2. equipe interna (INTERNAL_STAFF_EMAILS ou profiles.role admin/support/owner).
// Checado na página /app/planta-humanizada-3, no redirecionamento da Planta
// clássica e em toda rota /api/plan3/* antes de upload, débito ou chamada paga.
// Desligar a chave tira o 3.0 do ar sem deploy de código.

import type { SupabaseClient } from '@supabase/supabase-js'
import { isInternalStaff } from '@/lib/auth/privileged'

export function plan3FlagOn(): boolean {
  return process.env.PLAN3_ENABLED === '1'
}

export async function canUsePlan3(
  admin: SupabaseClient,
  user: { id: string; email?: string | null } | null | undefined,
): Promise<boolean> {
  if (!plan3FlagOn() || !user?.id) return false
  return isInternalStaff(admin, user)
}
