// Animar 3.0 · acesso. SERVER-ONLY.
//
// Aberto a todo usuário logado desde 07/12/2026 (dono: "pode ligar a chave
// para todo mundo"), atrás de uma única chave, ANIMAR3_ENABLED=1 (flag privada
// de servidor, desligada por padrão). Desligar a chave tira o 3.0 do ar sem
// deploy de código: a página some, /api/animar3/jobs responde 404 e o menu
// Animar volta a abrir o clássico.
// Até então havia um 2º portão (só equipe interna), como no Renderizar e no
// Ampliar 3.0.
// Checado na página /app/animar-3, no redirecionamento de /app/video e na
// rota /api/animar3/jobs antes de débito ou qualquer chamada paga.

import type { SupabaseClient } from '@supabase/supabase-js'

export function animar3FlagOn(): boolean {
  return process.env.ANIMAR3_ENABLED === '1'
}

/**
 * Animar 3.5: Deneb 3.5 e Capella 3.5 (lib/animar3/engines) aparecem na tela e
 * passam na rota só com ANIMAR35_ENABLED=1, além da chave do 3.0. Desligada
 * por padrão; desligar tira os dois motores sem deploy.
 */
export function animar35FlagOn(): boolean {
  return animar3FlagOn() && process.env.ANIMAR35_ENABLED === '1'
}

export async function canUseAnimar3(
  _admin: SupabaseClient,
  user: { id: string; email?: string | null } | null | undefined,
): Promise<boolean> {
  return animar3FlagOn() && !!user?.id
}
