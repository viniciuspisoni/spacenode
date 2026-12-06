// Tela do convite de equipe, no visual da Equipe 3.0. Só apresentação: a página
// (page.tsx) lê o convite e decide o estado.

import Link from 'next/link'
import styles from '../../Equipe.module.css'
import AcceptInvite from './AcceptInvite'

export type InviteRole = 'admin' | 'member'

export type InviteState =
  | { kind: 'missing' }
  | { kind: 'closed'; wsName: string; why: 'accepted' | 'revoked' | 'expired' }
  | { kind: 'wrong-account'; wsName: string; inviteEmail: string; userEmail: string; next: string }
  | { kind: 'open'; wsName: string; role: InviteRole; inviterName: string | null; expiresLabel: string; token: string }

const ROLE_LABEL: Record<InviteRole, string> = { admin: 'admin', member: 'membro' }

const PERKS: Record<InviteRole, { h: string; p: string }[]> = {
  member: [
    { h: 'Gere.', p: 'Você usa o saldo de nodes do escritório em todas as ferramentas.' },
    { h: 'Envie.', p: 'Mande uma imagem para revisão; quem gerencia a equipe aprova ou pede ajuste, e a resposta chega por email.' },
    { h: 'Padronize.', p: 'Os estilos do escritório já aparecem no Renderizar 3.0: luz, motor, texto de cena e os materiais que o escritório especifica.' },
    { h: 'Seu espaço.', p: 'O espaço pessoal fica pausado enquanto você estiver na equipe. Seus projetos continuam seus.' },
  ],
  admin: [
    { h: 'Gere.', p: 'Você usa o saldo de nodes do escritório em todas as ferramentas.' },
    { h: 'Revise.', p: 'Aprove ou peça ajuste no que a equipe envia, e acompanhe o mural com tudo o que o escritório gerou.' },
    { h: 'Acompanhe.', p: 'Consumo por pessoa e por mês, estilos do escritório e convites para os assentos do plano.' },
    { h: 'Seu espaço.', p: 'O espaço pessoal fica pausado enquanto você estiver na equipe. Seus projetos continuam seus.' },
  ],
}

const CLOSED_TITLE = { accepted: 'Já usado.', revoked: 'Cancelado.', expired: 'Expirado.' } as const

export default function InviteView({ state }: { state: InviteState }) {
  if (state.kind === 'missing') {
    return (
      <Closed title="Não encontrado.">
        Confira se o link está completo. Se continuar assim, peça um convite novo a quem gerencia a equipe.
      </Closed>
    )
  }

  if (state.kind === 'closed') {
    return (
      <Closed title={CLOSED_TITLE[state.why]} eyebrow={`${state.wsName} · Convite`}>
        {state.why === 'accepted'
          ? 'Este convite já foi aceito. Se a equipe não aparece para você, entre com a conta que aceitou.'
          : 'Peça um convite novo a quem gerencia a equipe.'}
      </Closed>
    )
  }

  if (state.kind === 'wrong-account') {
    return (
      <Closed title="Para outra conta." eyebrow={`${state.wsName} · Convite`}
        action={
          <form action="/auth/signout" method="POST">
            <input type="hidden" name="next" value={state.next} />
            <button type="submit" className={styles.cta}>Sair e entrar com outra conta</button>
          </form>
        }>
        Este convite é para <b>{state.inviteEmail}</b>, e você entrou como <b>{state.userEmail}</b>.
        Entre com a conta do convite para aceitar.
      </Closed>
    )
  }

  return (
    <div className={styles.page}>
      <div className={styles.wrap}>
        <header className={`${styles.section} ${styles.hero}`}>
          <div className={styles.heroTop}>
            <p className={styles.eyebrow}>Convite · Equipe</p>
            <p className={styles.eyebrow}>Vale até {state.expiresLabel}</p>
          </div>
          <h1 className={`${styles.title} ${styles.inviteTitle}`}>
            Entre na equipe.
            <span>{state.wsName}</span>
          </h1>
          <p className={styles.lead}>
            {state.inviterName ? <>{state.inviterName} chamou você</> : <>Você recebeu um convite</>} para entrar como{' '}
            <b className={styles.inviteRole}>{ROLE_LABEL[state.role]}</b>.
          </p>
          <AcceptInvite token={state.token} />
        </header>

        <section className={styles.section} aria-labelledby="eq-invite-perks">
          <div className={styles.head}>
            <p className={styles.eyebrow} id="eq-invite-perks">Na equipe</p>
          </div>
          <ol className={styles.steps}>
            {PERKS[state.role].map((x, i) => (
              <li key={x.h} className={styles.step}>
                <span className={styles.stepN}>{String(i + 1).padStart(2, '0')}</span>
                <h3>{x.h}</h3>
                <p>{x.p}</p>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  )
}

function Closed({ title, eyebrow = 'Convite · Equipe', action, children }: {
  title: string
  eyebrow?: string
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className={styles.page}>
      <div className={styles.wrap}>
        <header className={`${styles.section} ${styles.hero}`}>
          <div className={styles.heroTop}>
            <p className={styles.eyebrow}>{eyebrow}</p>
          </div>
          <h1 className={`${styles.title} ${styles.inviteTitle}`}>
            Convite.
            <span>{title}</span>
          </h1>
          <p className={styles.lead}>{children}</p>
          <div className={styles.upsellActions}>
            {action}
            <Link href="/app" className={styles.ghost}>Voltar ao app</Link>
          </div>
        </header>
      </div>
    </div>
  )
}
