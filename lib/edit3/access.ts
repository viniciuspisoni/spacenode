// Editar 3.0 · acesso. SERVER-ONLY.
//
// Aberto a todo usuário logado desde 07/12/2026 (dono: "vamos botar em
// produção o editar 3.0"), atrás de uma única chave, EDIT3_ENABLED=1 (flag
// privada de servidor, desligada por padrão). Desligar a chave tira o 3.0 do
// ar sem deploy de código: a página some, as rotas /api/edit3/* respondem 404
// e o menu Editar volta a abrir o clássico.
// Até então havia um 2º portão (só equipe interna), como no Renderizar e no
// Animar 3.0.
// Checado na página E em toda rota /api/edit3/* antes de upload, débito ou
// qualquer chamada paga.

import type { SupabaseClient } from '@supabase/supabase-js'

export function edit3FlagOn(): boolean {
  return process.env.EDIT3_ENABLED === '1'
}

export async function canUseEdit3(
  _admin: SupabaseClient,
  user: { id: string; email?: string | null } | null | undefined,
): Promise<boolean> {
  return edit3FlagOn() && Boolean(user?.id)
}
