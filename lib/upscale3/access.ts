// Ampliar 3.0 · acesso. SERVER-ONLY.
//
// Aberto a todo usuário logado desde 04/12/2026 (dono: "abra o Ampliar 3.0
// para todos"), atrás de uma única chave, UPSCALE3_ENABLED=1 (flag privada de
// servidor, desligada por padrão). Desligar a chave tira o 3.0 do ar sem deploy
// de código: a página some, /api/upscale3 responde 404 e o menu Ampliar e o
// botão "Ampliar" do Histórico voltam a abrir o clássico.
// Até então havia um 2º portão (só equipe interna), como no Renderizar 3.0.
// Checado na página /app/ampliar-3, no redirecionamento de /app/upscale e na
// rota /api/upscale3 antes de upload, débito ou qualquer chamada paga.

import type { SupabaseClient } from '@supabase/supabase-js'

export function upscale3FlagOn(): boolean {
  return process.env.UPSCALE3_ENABLED === '1'
}

export async function canUseUpscale3(
  _admin: SupabaseClient,
  user: { id: string; email?: string | null } | null | undefined,
): Promise<boolean> {
  return upscale3FlagOn() && !!user?.id
}
