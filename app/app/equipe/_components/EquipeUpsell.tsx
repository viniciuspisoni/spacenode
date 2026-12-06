// Equipe abaixo do Pro: a página apresenta o módulo e leva aos planos. Quem já
// tinha equipe formada num plano sem Equipe (antes da regra do Pro, ou depois de
// descer de plano) continua vendo as pessoas e pode removê-las: os membros
// seguem usando a conta do escritório, só não entra gente nova.

import Link from 'next/link'
import { getPlanById } from '@/lib/plans'
import type { PersonView } from '@/lib/equipe/types'
import styles from '../Equipe.module.css'
import TeamPeople from './TeamPeople'
import { num } from './format'

const PERKS = [
  { h: 'Revise.', p: 'A equipe envia a imagem; você aprova ou pede ajuste com um comentário. Cada um recebe a resposta por email.' },
  { h: 'Acompanhe.', p: 'Um mural com tudo o que o escritório gerou, por pessoa, período e ferramenta.' },
  { h: 'Controle.', p: 'Nodes por pessoa e por mês, até quando o saldo dura e a planilha do mês para repassar o custo por projeto.' },
  { h: 'Padronize.', p: 'Estilos do escritório no Renderizar 3.0: luz, motor, texto de cena e materiais, aplicados com um clique.' },
]

export default function EquipeUpsell({ workspaceName, people, isManager }: {
  workspaceName: string
  /** Membros que já estavam (equipe congelada). Vazio na conta individual. */
  people: PersonView[]
  isManager: boolean
}) {
  const pro = getPlanById('pro')
  const studio = getPlanById('studio')
  const frozen = people.length > 1

  return (
    <div className={styles.page}>
      <div className={styles.wrap}>
        <header className={`${styles.section} ${styles.hero}`}>
          <div className={styles.heroTop}>
            <p className={styles.eyebrow}>{workspaceName} · Equipe</p>
          </div>
          <h1 className={styles.title}>
            Equipe.
            <span>A partir do Pro.</span>
          </h1>
          <p className={styles.lead}>
            O escritório inteiro numa conta só: a equipe usa o mesmo saldo, você revisa o que sai e mantém o padrão visual de todo mundo.
          </p>
          <div className={styles.ladder}>
            <div className={styles.rung}><strong>{pro?.name ?? 'Pro'}</strong><span>{num(pro?.seats ?? 2)} assentos · você + {num((pro?.seats ?? 2) - 1)}</span></div>
            <div className={styles.rung}><strong>{studio?.name ?? 'Studio'}</strong><span>{num(studio?.seats ?? 5)} assentos · cota por pessoa</span></div>
          </div>
          <div className={styles.upsellActions}>
            <Link href="/app/billing" className={styles.cta}>Ver planos <span aria-hidden="true">→</span></Link>
            <span className={styles.muted} style={{ fontSize: 14 }}>Os assentos contam você.</span>
          </div>
        </header>

        <section className={styles.section} aria-labelledby="eq-perks">
          <div className={styles.head}>
            <p className={styles.eyebrow} id="eq-perks">O que vem com a Equipe</p>
          </div>
          <ol className={styles.steps}>
            {PERKS.map((x, i) => (
              <li key={x.h} className={styles.step}>
                <span className={styles.stepN}>{String(i + 1).padStart(2, '0')}</span>
                <h3>{x.h}</h3>
                <p>{x.p}</p>
              </li>
            ))}
          </ol>
        </section>

        {frozen && (
          <section className={styles.section} aria-labelledby="eq-frozen">
            <div className={styles.head}>
              <p className={styles.eyebrow} id="eq-frozen">Quem já está no escritório</p>
              <p className={styles.note}>Continuam usando a conta do escritório. Para convidar mais gente, mude para o Pro ou o Studio.</p>
            </div>
            <TeamPeople people={people} invites={[]} seatLimit={1} isManager={isManager}
              quotasEnabled={false} canInvite={false} showFeedLink={false} showInvite={false} />
          </section>
        )}
      </div>
    </div>
  )
}
