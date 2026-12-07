// Planta Humanizada 3.0 · comparação de motores (ramo version=3 da rota
// clássica) · acesso. SERVER-ONLY.
//
// A Planta 3.0 que o usuário vê é a tela de /app/planta-humanizada-3
// (lib/plan3, aberta a todos desde 07/12/2026). Este ramo é o banco de testes
// de motores da #417 (Vega × Quasar × Antares, tests/planta3/bench) e continua
// só para a equipe. Dois portões, os dois obrigatórios:
//   1. PLANTA3_ENABLED=1 — a mesma chave da tela nova (lib/plan3/access).
//   2. equipe interna (INTERNAL_STAFF_EMAILS ou profiles.role admin/support/owner).
// Checado no ramo 3.0 de /api/apresentar/humanized-plan antes de upload, débito
// ou qualquer chamada paga. Sem os dois, a rota segue servindo só a Planta 2.x
// (site e plugin do SketchUp), como antes.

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
