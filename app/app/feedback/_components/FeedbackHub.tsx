// A lista das fichas beta (/app/feedback): só apresentação. A página checa o
// acesso; aqui entra tudo pronto.

import Link from 'next/link'
import { cadenceLabel, type BetaFeedbackAccess } from '@/lib/beta-feedback/access'
import { GERAL_FORM, PROJETO_FORM } from '@/lib/beta-feedback/forms'
import styles from '../Feedback.module.css'

const longDate = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', timeZone: 'America/Sao_Paulo' }).format(new Date(iso))

type Status = { strong: string; sub: string; due: boolean }

export default function FeedbackHub({ access }: { access: BetaFeedbackAccess }) {
  const { participant, team, cadenceDays, last, checkinDue, nextCheckinAt } = access

  const geral: Status = last.geral
    ? { strong: `Respondida em ${longDate(last.geral)}`, sub: 'Mudou de ideia ou apareceu algo novo? Pode mandar outra.', due: false }
    : { strong: 'Ainda não respondida', sub: `Uma vez só, uns ${GERAL_FORM.minutes} minutos.`, due: participant }

  const projeto: Status = !participant
    ? { strong: 'Prévia da equipe', sub: 'Sem ritmo: você vê as fichas por ser da equipe SpaceNode.', due: false }
    : checkinDue || !nextCheckinAt || !last.projeto
      ? { strong: 'Check-in em aberto', sub: last.projeto ? `O último foi em ${longDate(last.projeto)}.` : 'Ainda não feito.', due: true }
      : { strong: `Próximo a partir de ${longDate(nextCheckinAt)}`, sub: `O último foi em ${longDate(last.projeto)}. Pode mandar antes, um por projeto.`, due: false }

  const items = [
    { form: GERAL_FORM, href: '/app/feedback/geral', status: geral, cta: last.geral ? 'Responder de novo' : 'Responder' },
    { form: PROJETO_FORM, href: '/app/feedback/projeto', status: projeto, cta: 'Fazer check-in' },
  ]

  return (
    <div className={styles.page}>
      <div className={styles.wrap}>
        <header className={`${styles.hero} ${styles.rise}`}>
          <p className={styles.eyebrow}>Grupo beta</p>
          <h1 className={styles.title}>Fichas beta.<span>Elas decidem o que vem depois.</span></h1>
          <p className={styles.lead}>
            {participant
              ? <>Você está no grupo beta{team ? <> pela equipe <strong>{team.name}</strong></> : null}. A ficha geral é uma vez só; o check-in do projeto se repete {cadenceLabel(cadenceDays)}, um para cada projeto em que você gerou imagens.</>
              : <>Prévia da equipe: o que você enviar entra como interno e fica fora dos números do painel.</>}
          </p>
        </header>

        <ol className={`${styles.forms} ${styles.rise}`}>
          {items.map(({ form, href, status, cta }, i) => (
            <li key={form.id} className={styles.formItem}>
              <span className={styles.formN}>{String(i + 1).padStart(2, '0')}</span>
              <div>
                <h2 className={styles.formName}>{form.name}</h2>
                <p className={styles.formSummary}>{form.summary} Uns {form.minutes} minutos.</p>
              </div>
              <p className={styles.formStatus} data-due={status.due ? '' : undefined}>
                <strong>{status.strong}</strong>
                {status.sub}
              </p>
              <Link href={href} className={status.due ? styles.cta : styles.linkCta}>
                {cta} <span aria-hidden="true">→</span>
              </Link>
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}
