// /app/equipe/membro/[userId] — virou o mural da Equipe filtrado pela pessoa
// (Equipe 3.0, 05/12/2026). A rota fica para os links antigos não quebrarem;
// quem decide se a pessoa pode ver o mural é a própria /app/equipe.

import { redirect } from 'next/navigation'

export default async function MembroPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params
  redirect(`/app/equipe?pessoa=${encodeURIComponent(userId)}#mural`)
}
