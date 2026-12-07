// Parcerias 3.0 (/app/parcerias) — só apresentação: page.tsx busca tudo e passa
// pronto, para a tela poder ser montada sem sessão na verificação.
//
// Abertura com o link (copiar, WhatsApp, compartilhar do sistema) e, quando já
// há indicações, os números grandes. Depois: 01 Indicações, 02 Nodes recebidos
// (extrato com a validade de cada prêmio) e 03 Como funciona. Sem indicações,
// "Como funciona" vem primeiro: é o que a pessoa precisa ler.

import Link from 'next/link'
import {
  REFERRAL_STATUS_LABEL, displayUrl, formatDate, num, plural,
  type ReferralStatus, type RewardState,
} from '@/lib/referrals/view'
import styles from '../Parcerias.module.css'
import ShareLink from './ShareLink'

export interface ReferralItem {
  id: string
  /** E-mail mascarado ("a***@gmail.com"). */
  who: string
  createdAt: string
  status: ReferralStatus
  /** Nome do plano quando há assinatura ("Pro"). */
  plan: string | null
  /** Nodes do próximo pagamento; 0 fora de "Assinando". */
  reward: number
  /** Valor fixo de 200 de uma parceria antiga. */
  fixed: boolean
  payments: number
  received: number
  lastPaymentAt: string | null
}

export interface RewardItem {
  id: string
  who: string
  receivedAt: string
  nodes: number
  remaining: number
  expiresAt: string | null
  state: RewardState
}

export interface ParceriasViewProps {
  url: string
  items: ReferralItem[]
  rewards: RewardItem[]
  summary: { earned: number; available: number; nextExpiry: string | null }
  ladder: { name: string; nodes: number }[]
  /** Validade dos prêmios novos; null quando não vencem. */
  validity: { months: number; since: string } | null
}

const STATUS_CLASS: Record<ReferralStatus, string> = {
  paying: styles.statusOn,
  no_reward: styles.statusMute,
  ended: '',
  waiting: styles.statusMute,
}

export default function ParceriasView(p: ParceriasViewProps) {
  const active = p.items.filter(item => item.status === 'paying')
  const potential = active.reduce((sum, item) => sum + item.reward, 0)
  const hasItems = p.items.length > 0

  const sections = hasItems
    ? [
        { id: 'indicacoes', label: 'Indicações', count: active.length },
        ...(p.rewards.length ? [{ id: 'recebidos', label: 'Nodes recebidos' }] : []),
        { id: 'como', label: 'Como funciona' },
      ]
    : [
        { id: 'como', label: 'Como funciona' },
        { id: 'indicacoes', label: 'Indicações' },
      ]
  const n = (id: string) => String(sections.findIndex(s => s.id === id) + 1).padStart(2, '0')

  const indicacoes = (
    <section key="indicacoes" className={styles.section} id="indicacoes" aria-labelledby="pc-indicacoes">
      <div className={styles.head}>
        <div className={styles.headTitle}>
          <span className={styles.sectionN}>{n('indicacoes')}</span>
          <h2 className={styles.h2} id="pc-indicacoes">Indicações</h2>
        </div>
        {hasItems && <p className={styles.note}>Contas criadas pelo seu link, da mais nova para a mais antiga.</p>}
      </div>
      {hasItems ? (
        <ol className={styles.list}>
          {p.items.map((item, i) => (
            <li key={item.id} className={styles.row}>
              <span className={styles.rowN}>{String(p.items.length - i).padStart(2, '0')}</span>
              <div className={styles.who}>
                <strong>{item.who}</strong>
                <small>Cadastro em {formatDate(item.createdAt)}</small>
              </div>
              <span className={`${styles.status} ${STATUS_CLASS[item.status]}`}>{REFERRAL_STATUS_LABEL[item.status]}</span>
              <div className={styles.stat}>
                <strong>{item.status === 'paying' ? `+${num(item.reward)}` : '—'}</strong>
                <small>{rewardNote(item)}</small>
              </div>
              <div className={`${styles.stat} ${styles.statEnd}`}>
                <strong>{num(item.received)}</strong>
                <small>
                  {item.payments > 0
                    ? `${plural(item.payments, 'pagamento', 'pagamentos')} · último em ${formatDate(item.lastPaymentAt)}`
                    : 'nenhum pagamento ainda'}
                </small>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <div className={styles.empty}>
          <p>Ninguém criou conta pelo seu link ainda.</p>
          <p>Quando alguém se cadastrar, a indicação aparece aqui com a situação da assinatura e os nodes de cada pagamento.</p>
        </div>
      )}
    </section>
  )

  const como = (
    <section key="como" className={styles.section} id="como" aria-labelledby="pc-como">
      <div className={styles.head}>
        <div className={styles.headTitle}>
          <span className={styles.sectionN}>{n('como')}</span>
          <h2 className={styles.h2} id="pc-como">Como funciona</h2>
        </div>
      </div>
      <ol className={styles.steps}>
        <li className={styles.step}>
          <span className={styles.stepN}>01</span>
          <h3>Compartilhe.</h3>
          <p>Envie seu link para arquitetos, designers e escritórios. Quem criar a conta por ele fica ligado a você.</p>
        </li>
        <li className={styles.step}>
          <span className={styles.stepN}>02</span>
          <h3>A pessoa assina.</h3>
          <p>Essence, Pro ou Studio, no mensal ou no anual. O vínculo é registrado no cadastro e não muda depois.</p>
        </li>
        <li className={styles.step}>
          <span className={styles.stepN}>03</span>
          <h3>Você recebe.</h3>
          <p>Nodes extras a cada pagamento confirmado: todo mês no plano mensal, uma vez por ano no anual.</p>
        </li>
      </ol>
      <div className={styles.ladder} aria-label="Nodes por pagamento de cada plano">
        {p.ladder.map(rung => (
          <div key={rung.name} className={styles.rung}>
            <strong>{rung.name}</strong>
            <span><b>+{num(rung.nodes)}</b> nodes por pagamento</span>
          </div>
        ))}
      </div>
      <ul className={styles.rules}>
        <li>Vale só para contas novas. O convite fica guardado por 30 dias no navegador de quem abriu o link.</li>
        <li>Starter e Office (planos antigos), trocas de plano, cobranças pendentes e cadastros gratuitos não geram nodes.</li>
        <li>Se a assinatura da pessoa acabar, os próximos créditos param. O que você já recebeu continua no seu saldo extra.</li>
        <li>
          {p.validity
            ? `Nodes de indicação recebidos a partir de ${p.validity.since} valem ${p.validity.months} meses, como os nodes extras comprados; os anteriores não vencem.`
            : 'Nodes de indicação não vencem.'}
          {' '}Não são convertidos em dinheiro.
        </li>
      </ul>
    </section>
  )

  const recebidos = p.rewards.length > 0 && (
    <section key="recebidos" className={styles.section} id="recebidos" aria-labelledby="pc-recebidos">
      <div className={styles.head}>
        <div className={styles.headTitle}>
          <span className={styles.sectionN}>{n('recebidos')}</span>
          <h2 className={styles.h2} id="pc-recebidos">Nodes recebidos</h2>
        </div>
        <p className={styles.note}>
          Cada pagamento confirmado vira nodes extras no seu saldo. O extrato completo, com as compras, fica em{' '}
          <Link href="/app/billing">Planos</Link>.
        </p>
      </div>
      <ol className={styles.ledger}>
        {p.rewards.map(reward => (
          <li key={reward.id} className={styles.entry}>
            <span className={styles.entryDate}>{formatDate(reward.receivedAt)}</span>
            <div className={styles.who}>
              <strong>{reward.who}</strong>
              <small>{validityNote(reward)}</small>
            </div>
            <span className={`${styles.status} ${reward.state === 'available' ? '' : styles.statusMute}`}>
              {reward.state === 'available' ? `${num(reward.remaining)} no saldo` : reward.state === 'used' ? 'Usado' : 'Vencido'}
            </span>
            <strong className={styles.entryNodes}>+{num(reward.nodes)}</strong>
          </li>
        ))}
      </ol>
    </section>
  )

  return (
    <div className={styles.page}>
      <div className={styles.wrap}>
        <header className={`${styles.section} ${styles.hero}`}>
          <div className={styles.heroTop}>
            <p className={styles.eyebrow}>SpaceNode · Parcerias</p>
          </div>
          <h1 className={styles.title}>
            Parcerias.
            <span>
              {active.length > 0
                ? `${plural(active.length, 'assinatura', 'assinaturas')} pelo seu link.`
                : 'Indique quem projeta com você.'}
            </span>
          </h1>
          <p className={styles.lead}>
            Compartilhe seu link com quem projeta. Quando a pessoa assina, você recebe nodes extras no primeiro pagamento e em cada renovação.
          </p>

          <ShareLink url={p.url} display={displayUrl(p.url)} />

          {hasItems && (
            <div className={styles.facts}>
              <div className={styles.fact}>
                <strong>{num(active.length)}</strong>
                <span>assinando agora<small>de {plural(p.items.length, 'cadastro', 'cadastros')} pelo seu link</small></span>
              </div>
              <div className={styles.fact}>
                <strong>{num(potential)}</strong>
                <span>
                  nodes por ciclo
                  <small>{potential > 0 ? 'se todas as assinaturas renovarem' : 'quando alguém assinar'}</small>
                </span>
              </div>
              <div className={styles.fact}>
                <strong>{num(p.summary.earned)}</strong>
                <span>
                  nodes recebidos
                  <small>{earnedNote(p.summary)}</small>
                </span>
              </div>
            </div>
          )}

          <nav className={styles.subnav} aria-label="Seções de Parcerias">
            {sections.map(s => (
              <a key={s.id} href={`#${s.id}`}>
                {s.label}{'count' in s && s.count ? <b>{s.count}</b> : null}
              </a>
            ))}
          </nav>
        </header>

        {hasItems ? [indicacoes, recebidos, como] : [como, indicacoes]}
      </div>
    </div>
  )
}

function rewardNote(item: ReferralItem): string {
  switch (item.status) {
    case 'paying': return `nodes por pagamento · ${item.fixed ? 'valor fixo' : item.plan ?? 'plano pago'}`
    case 'no_reward': return `${item.plan ?? 'Este plano'} não gera prêmio`
    case 'ended': return 'sem crédito no próximo ciclo'
    case 'waiting': return 'a partir do primeiro pagamento'
  }
}

function validityNote(reward: RewardItem): string {
  if (!reward.expiresAt) return 'sem prazo de validade'
  return reward.state === 'expired' ? `venceu em ${formatDate(reward.expiresAt)}` : `vale até ${formatDate(reward.expiresAt)}`
}

function earnedNote(summary: ParceriasViewProps['summary']): string {
  if (summary.earned === 0) return 'chegam a cada pagamento confirmado'
  if (summary.available === 0) return 'nenhum no saldo agora'
  const left = `${num(summary.available)} ainda no saldo`
  return summary.nextExpiry ? `${left} · o primeiro vence em ${formatDate(summary.nextExpiry)}` : left
}
