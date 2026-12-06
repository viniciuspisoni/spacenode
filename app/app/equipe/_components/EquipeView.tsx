// Equipe 3.0 (/app/equipe) — só apresentação: page.tsx busca tudo e passa pronto,
// para a tela poder ser montada sem sessão na verificação.
//
// Gestor (dono/admin): abertura com saldo do escritório, imagens do mês e fila;
// 01 Revisão, 02 Mural, 03 Pessoas (com convite e assentos), 04 Consumo,
// 05 Estilo da equipe. Membro: os próprios números, as próprias revisões, os
// estilos e a própria linha — o trabalho dos colegas continua com o gestor.

import Link from 'next/link'
import type { MonthUsage } from '@/lib/equipe/usage'
import type { TeamStyle } from '@/lib/equipe/styles'
import type { PersonView, ReviewWithImage, TeamGeneration, TeamInvite } from '@/lib/equipe/types'
import styles from '../Equipe.module.css'
import { num, plural } from './format'
import MyReviews from './MyReviews'
import ReviewQueue from './ReviewQueue'
import TeamFeed from './TeamFeed'
import TeamPeople from './TeamPeople'
import TeamStyles, { type EngineOption } from './TeamStyles'
import UsagePanel from './UsagePanel'

export interface EquipeViewProps {
  workspaceName: string
  isManager: boolean
  selfId: string
  seatLimit: number
  quotasEnabled: boolean
  people: PersonView[]
  invites: TeamInvite[]
  /** Saldo da bolsa do escritório (do dono). */
  balance: number
  /** Dias que o saldo dura no ritmo recente; null sem consumo. */
  daysLeft: number | null
  monthLabel: string
  /** Imagens e nodes do mês corrente (do escritório, no gestor; da pessoa, no membro). */
  month: { images: number; nodes: number }
  approvedThisMonth: number
  pending: ReviewWithImage[]
  mine: ReviewWithImage[]
  feed: { items: TeamGeneration[]; nextCursor: string | null } | null
  initialPerson: string | null
  /** 12 meses; null quando o consumo ainda não está disponível. */
  usage: MonthUsage[] | null
  styles: TeamStyle[] | null
  engines: EngineOption[]
  render3Href: string | null
  now?: Date
}

const LOW_NODES = 30

export default function EquipeView(p: EquipeViewProps) {
  const names = Object.fromEntries(p.people.map(x => [x.userId, x.name]))
  const self = p.people.find(x => x.isSelf)
  const reviewers = p.people.filter(x => x.role !== 'member' && !x.isSelf).map(x => x.name)
  const seatsUsed = p.people.length + p.invites.length
  const low = p.balance < LOW_NODES

  const sections = p.isManager
    ? [
        { id: 'revisar', label: 'Revisão', count: p.pending.length },
        { id: 'mural', label: 'Mural' },
        { id: 'pessoas', label: 'Pessoas' },
        ...(p.usage ? [{ id: 'consumo', label: 'Consumo' }] : []),
        ...(p.styles ? [{ id: 'estilo', label: 'Estilo da equipe' }] : []),
      ]
    : [
        { id: 'revisoes', label: 'Suas revisões' },
        ...(p.styles ? [{ id: 'estilo', label: 'Estilo da equipe' }] : []),
        { id: 'pessoas', label: 'Você na equipe' },
      ]
  const n = (id: string) => String(sections.findIndex(s => s.id === id) + 1).padStart(2, '0')

  return (
    <div className={styles.page}>
      <div className={styles.wrap}>
        <header className={`${styles.section} ${styles.hero}`}>
          <div className={styles.heroTop}>
            <p className={styles.eyebrow}>{p.workspaceName} · Equipe</p>
            {p.isManager && (
              <div className={styles.seats} aria-label={`${seatsUsed} de ${p.seatLimit} assentos em uso`}>
                <span className={styles.seatDots} aria-hidden="true">
                  {Array.from({ length: Math.max(p.seatLimit, seatsUsed) }, (_, i) => (
                    <span key={i} className={`${styles.seatDot} ${i < p.people.length ? styles.seatDotOn : i < seatsUsed ? styles.seatDotPending : ''}`} />
                  ))}
                </span>
                {num(seatsUsed)} de {num(p.seatLimit)} assentos
              </div>
            )}
          </div>
          <h1 className={styles.title}>
            Equipe.
            <span>
              {p.isManager
                ? (p.people.length > 1 ? `${plural(p.people.length, 'pessoa', 'pessoas')}, um padrão.` : 'Convide quem produz com você.')
                : 'Seu trabalho no escritório.'}
            </span>
          </h1>
          <p className={styles.lead}>
            {p.isManager
              ? 'Revise o que a equipe gera, acompanhe o consumo de cada pessoa e deixe o padrão visual do escritório a um clique de todo mundo.'
              : `Envie imagens para revisão${reviewers.length ? ` (${reviewers.join(', ')})` : ''}, acompanhe as respostas e use os estilos do escritório no Renderizar 3.0.`}
          </p>

          <div className={styles.facts}>
            {p.isManager ? (
              <>
                <div className={`${styles.fact} ${low ? styles.factLow : ''}`}>
                  <strong>{num(p.balance)}</strong>
                  <span>
                    nodes do escritório
                    <small>{p.daysLeft !== null ? `dão para ~${plural(p.daysLeft, 'dia', 'dias')} no ritmo atual` : 'compartilhados por toda a equipe'}</small>
                    {low && <small><Link href="/app/billing">Comprar nodes</Link></small>}
                  </span>
                </div>
                <div className={styles.fact}>
                  <strong>{num(p.month.images)}</strong>
                  <span>imagens em {p.monthLabel}<small>{num(p.month.nodes)} nodes usados</small></span>
                </div>
                <div className={styles.fact}>
                  <strong>{num(p.pending.length)}</strong>
                  <span>para revisar<small>{plural(p.approvedThisMonth, 'aprovada', 'aprovadas')} em {p.monthLabel}</small></span>
                </div>
              </>
            ) : (
              <>
                <div className={styles.fact}>
                  <strong>{num(p.month.images)}</strong>
                  <span>suas imagens em {p.monthLabel}</span>
                </div>
                <div className={styles.fact}>
                  <strong>{num(p.month.nodes)}</strong>
                  <span>
                    seus nodes no mês
                    <small>{self?.cap !== null && self?.cap !== undefined ? `cota de ${num(self.cap)} por mês` : 'da conta do escritório'}</small>
                  </span>
                </div>
                <div className={`${styles.fact} ${low ? styles.factLow : ''}`}>
                  <strong>{num(p.balance)}</strong>
                  <span>nodes do escritório<small>compartilhados pela equipe</small></span>
                </div>
              </>
            )}
          </div>

          <nav className={styles.subnav} aria-label="Seções da Equipe">
            {sections.map(s => (
              <a key={s.id} href={`#${s.id}`}>
                {s.label}{'count' in s && s.count ? <b>{s.count}</b> : null}
              </a>
            ))}
          </nav>
        </header>

        {p.isManager && (
          <section className={styles.section} id="revisar" aria-labelledby="eq-revisar">
            <div className={styles.head}>
              <div className={styles.headTitle}>
                <span className={styles.sectionN}>{n('revisar')}</span>
                <h2 className={styles.h2} id="eq-revisar">Revisão</h2>
              </div>
              <p className={styles.note}>Aprove ou peça ajuste. Quem fez a imagem recebe a resposta por email.</p>
            </div>
            <ReviewQueue reviews={p.pending} names={names} />
            {p.mine.length > 0 && (
              <div style={{ marginTop: 48 }}>
                <p className={styles.eyebrow} style={{ marginBottom: 16 }}>Enviadas por você</p>
                <MyReviews reviews={p.mine} names={names} />
              </div>
            )}
          </section>
        )}

        {!p.isManager && (
          <section className={styles.section} id="revisoes" aria-labelledby="eq-revisoes">
            <div className={styles.head}>
              <div className={styles.headTitle}>
                <span className={styles.sectionN}>{n('revisoes')}</span>
                <h2 className={styles.h2} id="eq-revisoes">Suas revisões</h2>
              </div>
            </div>
            <MyReviews reviews={p.mine} names={names} />
          </section>
        )}

        {p.isManager && p.feed && (
          <section className={styles.section} id="mural" aria-labelledby="eq-mural">
            <div className={styles.head}>
              <div className={styles.headTitle}>
                <span className={styles.sectionN}>{n('mural')}</span>
                <h2 className={styles.h2} id="eq-mural">Mural</h2>
              </div>
              <p className={styles.note}>Tudo o que a equipe gerou, do mais novo para o mais antigo. Só você e os admins veem.</p>
            </div>
            <TeamFeed initial={p.feed} people={p.people.map(x => ({ userId: x.userId, name: x.name }))} initialPerson={p.initialPerson} />
          </section>
        )}

        {p.isManager ? (
          <>
            <section className={styles.section} id="pessoas" aria-labelledby="eq-pessoas">
              <div className={styles.head}>
                <div className={styles.headTitle}>
                  <span className={styles.sectionN}>{n('pessoas')}</span>
                  <h2 className={styles.h2} id="eq-pessoas">Pessoas</h2>
                </div>
                <p className={styles.note}>Números de {p.monthLabel}. Clique no nome para ver o trabalho da pessoa no mural.</p>
              </div>
              <TeamPeople people={p.people} invites={p.invites} seatLimit={p.seatLimit} isManager
                quotasEnabled={p.quotasEnabled} canInvite={seatsUsed < p.seatLimit} showFeedLink />
            </section>

            {p.usage && (
              <section className={styles.section} id="consumo" aria-labelledby="eq-consumo">
                <div className={styles.head}>
                  <div className={styles.headTitle}>
                    <span className={styles.sectionN}>{n('consumo')}</span>
                    <h2 className={styles.h2} id="eq-consumo">Consumo</h2>
                  </div>
                  <p className={styles.note}>Nodes da conta do escritório nos últimos 12 meses. Escolha um mês para abrir.</p>
                </div>
                <UsagePanel months={p.usage} names={names} />
              </section>
            )}
          </>
        ) : null}

        {p.styles && (
          <section className={styles.section} id="estilo" aria-labelledby="eq-estilo">
            <div className={styles.head}>
              <div className={styles.headTitle}>
                <span className={styles.sectionN}>{n('estilo')}</span>
                <h2 className={styles.h2} id="eq-estilo">Estilo da equipe</h2>
              </div>
              <p className={styles.note}>A luz, o motor, o texto de cena e os materiais do escritório, salvos para todo mundo usar no Renderizar 3.0.</p>
            </div>
            <TeamStyles styles={p.styles} isManager={p.isManager} engines={p.engines} render3Href={p.render3Href} />
          </section>
        )}

        {!p.isManager && self && (
          <section className={styles.section} id="pessoas" aria-labelledby="eq-voce">
            <div className={styles.head}>
              <div className={styles.headTitle}>
                <span className={styles.sectionN}>{n('pessoas')}</span>
                <h2 className={styles.h2} id="eq-voce">Você na equipe</h2>
              </div>
              <p className={styles.note}>O trabalho de cada pessoa fica com ela; o dono e os admins acompanham o escritório.</p>
            </div>
            <TeamPeople people={[self]} invites={[]} seatLimit={p.seatLimit} isManager={false}
              quotasEnabled={false} canInvite={false} showFeedLink={false} />
          </section>
        )}
      </div>
    </div>
  )
}
