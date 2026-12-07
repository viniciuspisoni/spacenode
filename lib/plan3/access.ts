// Planta Humanizada 3.0 · acesso. SERVER-ONLY.
//
// Aberta a todo usuário logado desde 07/12/2026 (dono: "vamos finalizar para
// colocar em produção", abrindo direto para todos), atrás de uma única chave,
// PLANTA3_ENABLED=1 (flag privada de servidor, desligada por padrão). É a
// mesma chave que a #417 criou para a página de equipe: uma chave só para a
// Planta 3.0. Desligar tira o 3.0 do ar sem deploy de código: a página some,
// as rotas /api/plan3/* respondem 404 e o menu Planta humanizada volta a abrir
// a clássica.
// O ramo de comparação de motores da #417 (version=3 em
// /api/apresentar/humanized-plan, lib/planta3/access) continua só para a
// equipe, atrás da mesma chave.
// Checado na página /app/planta-humanizada-3, no redirecionamento da Planta
// clássica e em toda rota /api/plan3/* antes de upload, débito ou chamada paga.

import type { SupabaseClient } from '@supabase/supabase-js'

export function plan3FlagOn(): boolean {
  return process.env.PLANTA3_ENABLED === '1'
}

export async function canUsePlan3(
  _admin: SupabaseClient,
  user: { id: string; email?: string | null } | null | undefined,
): Promise<boolean> {
  return plan3FlagOn() && Boolean(user?.id)
}
