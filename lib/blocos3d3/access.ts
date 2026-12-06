// Blocos 3D 3.0 · acesso. SERVER-ONLY.
//
// Lança junto com o 3.0 (dono, 06/12/2026: "Todos junto com o 3.0"): aberto a
// todo usuário logado, atrás de uma única chave, BLOCOS3D3_ENABLED=1 (flag
// privada de servidor, desligada por padrão), como o Renderizar e o Ampliar
// 3.0. Desligar a chave tira o 3.0 do ar sem deploy de código: a página some,
// as rotas /api/blocos3d3/* respondem 404 e o menu Blocos 3D e o Histórico
// voltam a abrir o clássico.
// Até o lançamento havia um 2º portão (só equipe interna); saiu nesta versão.
// Checado na página /app/blocos-3d-3, no redirecionamento de /app/blocos-3d e
// em toda rota /api/blocos3d3/* antes de leitura, débito ou chamada paga.

import type { SupabaseClient } from '@supabase/supabase-js'

export function blocos3d3FlagOn(): boolean {
  return process.env.BLOCOS3D3_ENABLED === '1'
}

export async function canUseBlocos3D3(
  _admin: SupabaseClient,
  user: { id: string; email?: string | null } | null | undefined,
): Promise<boolean> {
  return blocos3d3FlagOn() && Boolean(user?.id)
}
