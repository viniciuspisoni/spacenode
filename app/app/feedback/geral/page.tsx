import FeedbackForm from '../_components/FeedbackForm'
import { longDate, requireBetaAccess } from '../access'

export const metadata = { title: 'Ficha geral · SpaceNode', robots: { index: false, follow: false } }

// A ficha geral do grupo beta: usabilidade e o que falta para produzir mais.
export default async function GeralFeedbackPage() {
  const { user, access } = await requireBetaAccess()
  const notes = [
    // Equipe: o envio entra como interno (fora dos números do painel).
    access.staff && 'Prévia da equipe: o seu envio entra como interno e fica fora dos números.',
    access.last.geral && `Você mandou esta ficha em ${longDate(access.last.geral)}. Esta vai como uma nova rodada.`,
  ].filter((n): n is string => !!n)

  return <FeedbackForm formId="geral" userId={user.id} notes={notes} />
}
