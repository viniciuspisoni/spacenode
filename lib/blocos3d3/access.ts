// Blocos 3D 3.0 · acesso. SERVER-ONLY.
//
// Escondido até o dono liberar, como o Renderizar 3.0. Dois portões, os dois
// obrigatórios:
//   1. BLOCOS3D3_ENABLED=1 — flag privada de servidor, desligada por padrão.
//   2. equipe interna (INTERNAL_STAFF_EMAILS ou profiles.role admin/support/owner).
// Checado na página /app/blocos-3d-3, no redirecionamento de /app/blocos-3d e
// em toda rota /api/blocos3d3/* antes de leitura, débito ou chamada paga.
// Abrir a todos = trocar canUseBlocos3D3 para só a flag (como o Ampliar 3.0).

import type { SupabaseClient } from '@supabase/supabase-js'
import { isInternalStaff } from '@/lib/auth/privileged'

export function blocos3d3FlagOn(): boolean {
  return process.env.BLOCOS3D3_ENABLED === '1'
}

export async function canUseBlocos3D3(
  admin: SupabaseClient,
  user: { id: string; email?: string | null } | null | undefined,
): Promise<boolean> {
  if (!blocos3d3FlagOn() || !user?.id) return false
  return isInternalStaff(admin, user)
}
