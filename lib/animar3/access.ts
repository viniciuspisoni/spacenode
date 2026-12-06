// Animar 3.0 · acesso. SERVER-ONLY.
//
// Dois portões, os dois obrigatórios (decisão do dono, 06/12/2026: "chave,
// equipe primeiro", como o Renderizar e o Ampliar 3.0 começaram):
//   1. ANIMAR3_ENABLED=1 — flag privada de servidor, desligada por padrão.
//   2. equipe interna (INTERNAL_STAFF_EMAILS ou profiles.role admin/support/owner).
// Checado na página /app/animar-3, no redirecionamento de /app/video e na
// rota /api/animar3/jobs antes de débito ou qualquer chamada paga. Para abrir a
// todos, tirar o 2º portão aqui (como na #406 do Ampliar).

import type { SupabaseClient } from '@supabase/supabase-js'
import { isInternalStaff } from '@/lib/auth/privileged'

export function animar3FlagOn(): boolean {
  return process.env.ANIMAR3_ENABLED === '1'
}

export async function canUseAnimar3(
  admin: SupabaseClient,
  user: { id: string; email?: string | null } | null | undefined,
): Promise<boolean> {
  if (!animar3FlagOn() || !user?.id) return false
  return isInternalStaff(admin, user)
}
