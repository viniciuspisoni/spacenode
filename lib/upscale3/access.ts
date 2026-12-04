// Ampliar 3.0 · acesso. SERVER-ONLY.
//
// Escondido até o lançamento, como o Renderizar e o Editar 3.0. Dois portões,
// os dois obrigatórios:
//   1. UPSCALE3_ENABLED=1 — flag privada de servidor, desligada por padrão.
//   2. equipe interna (INTERNAL_STAFF_EMAILS ou profiles.role admin/support/owner).
// Checado na página /app/ampliar-3, no redirecionamento de /app/upscale e na
// rota /api/upscale3 antes de upload, débito ou qualquer chamada paga.

import type { SupabaseClient } from '@supabase/supabase-js'
import { isInternalStaff } from '@/lib/auth/privileged'

export function upscale3FlagOn(): boolean {
  return process.env.UPSCALE3_ENABLED === '1'
}

export async function canUseUpscale3(
  admin: SupabaseClient,
  user: { id: string; email?: string | null } | null | undefined,
): Promise<boolean> {
  if (!upscale3FlagOn() || !user?.id) return false
  return isInternalStaff(admin, user)
}
