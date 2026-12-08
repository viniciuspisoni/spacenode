import { cadenceLabel } from '@/lib/beta-feedback/access'
import { loadProjectFolders } from '@/lib/beta-feedback/folders'
import FeedbackForm from '../_components/FeedbackForm'
import { longDate, requireBetaAccess } from '../access'

export const metadata = { title: 'Check-in do projeto · SpaceNode', robots: { index: false, follow: false } }

// Check-in do projeto: durante e depois das imagens de um projeto, toda semana ou
// a cada quinze dias. O projeto é uma pasta do Histórico (as com mais imagens no
// período primeiro; pela equipe, as de todos os membros) ou um nome escrito.
export default async function ProjetoFeedbackPage() {
  const { user, admin, access } = await requireBetaAccess()
  const folders = await loadProjectFolders(admin, user.id, access.cadenceDays, access.team?.id ?? null)

  const rhythm = access.participant
    ? access.team
      ? `Check-in ${cadenceLabel(access.cadenceDays)}, pela equipe ${access.team.name}. Um para cada projeto em que você trabalhou no período; a lista traz as pastas de toda a equipe.`
      : `Check-in ${cadenceLabel(access.cadenceDays)}. Um para cada projeto em que você gerou imagens no período.`
    : null
  const notes = [
    access.staff && 'Prévia da equipe: o seu envio entra como interno e fica fora dos números.',
    rhythm,
    access.last.projeto && !access.checkinDue && access.nextCheckinAt
      && `O último check-in foi em ${longDate(access.last.projeto)}; o próximo vence em ${longDate(access.nextCheckinAt)}. Pode mandar antes se tiver outro projeto.`,
  ].filter((n): n is string => !!n)

  return <FeedbackForm formId="projeto" userId={user.id} notes={notes} folders={folders} periodDays={access.cadenceDays} />
}
