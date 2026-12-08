import FeedbackHub from './_components/FeedbackHub'
import { requireBetaAccess } from './access'

export const metadata = { title: 'Fichas beta · SpaceNode', robots: { index: false, follow: false } }

// As fichas do grupo beta: a geral (uma vez) e o check-in do projeto (toda semana
// ou a cada quinze dias, um por projeto). Só para quem o dono ativou em /admin/beta,
// sozinho ou pela equipe, e para a equipe interna (para conferir).
export default async function FeedbackHubPage() {
  const { access } = await requireBetaAccess()
  return <FeedbackHub access={access} />
}
