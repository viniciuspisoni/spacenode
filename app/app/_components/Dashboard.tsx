// Dashboard (/app) na identidade do 3.0. Só apresentação: page.tsx busca os dados
// e passa tudo pronto, para a tela poder ser montada sem sessão na verificação.
// Ordem: abertura com o último render (ou o convite do primeiro), rascunho guardado,
// os três tempos do primeiro projeto, números da conta, recentes e ferramentas.

import Link from 'next/link'
import DashboardViewPing from '@/components/app/DashboardViewPing'
import { getRenderTitle } from '@/lib/render-display'
import styles from '../Dashboard.module.css'
import DraftNotice from './DraftNotice'
import GuideButton from './GuideButton'
import { RecentCard, type RecentRender } from './RecentCard'
import Retrospectiva from './Retrospectiva'

export type DashboardTool = {
  id: string
  href: string
  label: string
  desc: string
  beta?: boolean
}

export interface DashboardProps {
  userId: string
  firstName: string
  planName: string
  /** Nodes por mês do plano; 0 no gratuito. */
  planTotal: number
  planBalance: number
  extraBalance: number
  totalRenders: number
  monthRenders: number
  renders: RecentRender[]
  tools: DashboardTool[]
  /** Nodes por render do motor padrão do 3.0, para a estimativa; null sem acesso ao 3.0.
   *  O nome do motor não vai para a tela: o padrão muda e a conta fala só da versão. */
  render3: { nodes: number } | null
  /** Retrospectiva do ano (cartões no estilo stories); null quando não se aplica.
   *  autoOpen = pode abrir sozinha (o tour de boas-vindas não está na fila). */
  retro?: { autoOpen: boolean } | null
  /** Convite do grupo beta (um por vez): a ficha geral ainda não respondida ou o check-in do projeto vencido. */
  betaInvite?: 'geral' | 'projeto' | null
  /** Para testes e capturas; em produção é a hora do servidor. */
  now?: Date
}

const LOW_NODES = 10

const num = (n: number) => n.toLocaleString('pt-BR')

// O servidor roda em UTC: sem o fuso, a data virava o dia seguinte às 21h de Brasília.
const today = (now: Date) =>
  new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Sao_Paulo' }).format(now)

const shortDate = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(iso))

// A capa é o último render pronto de verdade: Ampliar pode sair em 8K (peso demais para
// uma capa) e o vídeo não tem imagem própria.
function coverOf(renders: RecentRender[]): RecentRender | null {
  return renders.find(r => r.status === 'completed' && !!r.output_url && r.ambient !== 'upscale' && r.ambient !== 'video') ?? null
}

export default function Dashboard({
  userId, firstName, planName, planTotal, planBalance, extraBalance,
  totalRenders, monthRenders, renders, tools, render3, retro = null, betaInvite = null, now = new Date(),
}: DashboardProps) {
  const isNew = totalRenders === 0
  const cover = coverOf(renders)
  const available = planBalance + extraBalance
  const low = available < LOW_NODES
  const planUsed = planTotal > 0 ? Math.max(0, planTotal - planBalance) : 0
  const usage = planTotal > 0 ? Math.min(1, planUsed / planTotal) : 0
  const renders3 = render3 && render3.nodes > 0 ? Math.floor(available / render3.nodes) : null

  return (
    <div className={styles.page}>
      <DashboardViewPing />
      <div className={styles.wrap}>
        <header className={`${styles.section} ${styles.hero} ${cover ? styles.heroImage : ''}`}>
          {cover?.output_url && (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className={styles.heroImg} src={cover.output_url} alt="" fetchPriority="high" />
              <div className={styles.heroShade} />
            </>
          )}
          <div className={styles.heroTop}>
            <p className={styles.eyebrow}>{today(now)}</p>
            {cover && <p className={styles.heroMeta}>Seu último render · {getRenderTitle(cover)} · {shortDate(cover.created_at)}</p>}
          </div>
          <div className={styles.heroBody}>
            <h1 className={styles.title}>
              Olá, {firstName}.
              <span>{isNew ? 'Comece pelo primeiro render.' : 'Qual é o próximo projeto?'}</span>
            </h1>
            {isNew && (
              <p className={styles.lead}>
                Envie um print do SketchUp, Revit, Archicad ou Blender. A SpaceNode gera o render preservando a sua geometria.
              </p>
            )}
            <div className={styles.actions}>
              <Link href="/app/generate" className={styles.cta}>
                {isNew ? 'Renderizar o primeiro' : 'Renderizar'} <span aria-hidden="true">→</span>
              </Link>
              {isNew
                ? <GuideButton className={styles.linkCta}>Começar com o guia</GuideButton>
                : <Link href="/app/history" className={styles.linkCta}>Abrir o histórico</Link>}
            </div>
          </div>
        </header>

        <DraftNotice key={userId} userId={userId} className={styles.section} />

        {betaInvite === 'geral' && (
          <section className={`${styles.draft} ${styles.section}`} aria-labelledby="dash-beta">
            <div className={styles.draftText}>
              <p className={styles.eyebrow} id="dash-beta">Grupo beta</p>
              <p>
                <strong>Você está no grupo beta.</strong>{' '}
                <span>Conte o que trava e o que falta para você produzir mais. Leva uns 8 minutos.</span>
              </p>
            </div>
            <Link className={styles.ctaSmall} href="/app/feedback/geral">
              Responder a ficha <span aria-hidden="true">→</span>
            </Link>
          </section>
        )}

        {betaInvite === 'projeto' && (
          <section className={`${styles.draft} ${styles.section}`} aria-labelledby="dash-beta">
            <div className={styles.draftText}>
              <p className={styles.eyebrow} id="dash-beta">Grupo beta · Check-in</p>
              <p>
                <strong>Hora do check-in do projeto.</strong>{' '}
                <span>Como foram as imagens desde o último, em uns 3 minutos. Um para cada projeto.</span>
              </p>
            </div>
            <Link className={styles.ctaSmall} href="/app/feedback/projeto">
              Fazer o check-in <span aria-hidden="true">→</span>
            </Link>
          </section>
        )}

        {isNew && (
          <section className={styles.section} aria-labelledby="dash-start">
            <div className={styles.head}>
              <p className={styles.eyebrow} id="dash-start">Primeiro projeto</p>
            </div>
            <ol className={styles.steps}>
              <li className={styles.step}>
                <span className={styles.stepN}>01</span>
                <h3>Envie.</h3>
                <p>Um print do seu modelo. Render básico ou foto do projeto também servem.</p>
              </li>
              <li className={styles.step}>
                <span className={styles.stepN}>02</span>
                <h3>Ajuste.</h3>
                <p>A configuração já vem pronta. Mude só o que precisar.</p>
              </li>
              <li className={styles.step}>
                <span className={styles.stepN}>03</span>
                <h3>Gere.</h3>
                <p>Compare com o print, depois edite, amplie ou anime a imagem.</p>
              </li>
            </ol>
          </section>
        )}

        <section className={styles.section} aria-labelledby="dash-numbers">
          <div className={styles.head}>
            <p className={styles.eyebrow} id="dash-numbers">Sua conta</p>
            {retro && (
              <Retrospectiva autoOpen={retro.autoOpen} firstName={firstName} className={styles.linkCta} />
            )}
          </div>
          <div className={styles.facts}>
            <div className={`${styles.fact} ${low ? styles.factLow : ''}`}>
              <strong>{num(available)}</strong>
              <span>
                nodes disponíveis
                {extraBalance > 0 && <small>{num(planBalance)} do plano · {num(extraBalance)} extras</small>}
                {renders3 !== null && renders3 > 0 && <small>≈ {num(renders3)} {renders3 === 1 ? 'render' : 'renders'} no 3.0</small>}
                {low && <small><Link href="/app/billing">Comprar nodes</Link></small>}
              </span>
            </div>
            <div className={styles.fact}>
              <strong>{num(totalRenders)}</strong>
              <span>imagens geradas<small>desde o início da conta</small></span>
            </div>
            <div className={styles.fact}>
              <strong>{num(monthRenders)}</strong>
              <span>neste mês<small>imagens criadas no período</small></span>
            </div>
          </div>

          <div className={styles.plan}>
            <div className={styles.planName}>
              <p className={styles.eyebrow}>Plano</p>
              <strong>{planName}</strong>
            </div>
            {planTotal > 0 ? (
              <>
                <div className={styles.planUsage}>
                  <div className={styles.track} role="meter" aria-label="Nodes do plano usados" aria-valuemin={0} aria-valuemax={planTotal} aria-valuenow={Math.min(planUsed, planTotal)}>
                    <div className={styles.fill} style={{ width: `${Math.round(usage * 100)}%` }} />
                  </div>
                  <p>{num(planUsed)} de {num(planTotal)} nodes do plano usados</p>
                </div>
                <Link href="/app/billing" className={styles.ctaGhost}>Gerenciar plano</Link>
              </>
            ) : (
              <>
                <p className={styles.planUsage}>Assine para receber nodes todo mês.</p>
                <Link href="/app/billing" className={styles.ctaSmall}>Ver planos</Link>
              </>
            )}
          </div>
        </section>

        {renders.length > 0 && (
          <section className={styles.section} aria-labelledby="dash-recent">
            <div className={styles.head}>
              <p className={styles.eyebrow} id="dash-recent">Recentes</p>
              <Link href="/app/history" className={styles.linkCta}>
                {totalRenders > renders.length ? `Ver todas as ${num(totalRenders)}` : 'Ver no histórico'} <span aria-hidden="true">→</span>
              </Link>
            </div>
            <ul className={styles.recentGrid}>
              {renders.map(r => (
                <li key={r.id}><RecentCard render={r} /></li>
              ))}
            </ul>
          </section>
        )}

        <section className={styles.section} aria-labelledby="dash-tools">
          <div className={styles.head}>
            <p className={styles.eyebrow} id="dash-tools">Ferramentas</p>
          </div>
          <ul className={styles.tools}>
            {tools.map((t, i) => (
              <li key={t.id}>
                <Link href={t.href} className={styles.tool}>
                  <span className={styles.toolN}>{String(i + 1).padStart(2, '0')}</span>
                  <span className={styles.toolName}>{t.label}{t.beta && <em>Beta</em>}</span>
                  <span className={styles.toolDesc}>{t.desc}</span>
                  <span className={styles.toolArrow} aria-hidden="true">→</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  )
}
