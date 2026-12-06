// Renderizar 3.0 · acesso. SERVER-ONLY.
//
// Lançamento oficial em 07/12/2026: aberto a todo usuário logado, atrás de
// uma única chave, RENDER3_ENABLED=1 (flag privada de servidor, desligada
// por padrão). Desligar a chave tira o 3.0 do ar sem deploy de código: a
// página some, as rotas /api/render3/* respondem 404 e o menu Renderizar
// volta a abrir o clássico.
// Até o lançamento havia um 2º portão (só equipe interna); saiu nesta versão.
// Checado na página E em toda rota /api/render3/* antes de upload, débito ou
// qualquer chamada paga.

import type { SupabaseClient } from '@supabase/supabase-js'

export function render3FlagOn(): boolean {
  return process.env.RENDER3_ENABLED === '1'
}

export async function canUseRender3(
  _admin: SupabaseClient,
  user: { id: string; email?: string | null } | null | undefined,
): Promise<boolean> {
  return render3FlagOn() && Boolean(user?.id)
}
