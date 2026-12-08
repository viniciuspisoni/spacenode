// Painel /admin/beta: só apresentação. page.tsx checa o staff e lê o banco;
// aqui entra tudo pronto, para a tela poder ser montada sem sessão na verificação.

import Link from 'next/link'
import type { BetaAdminData } from '@/lib/beta-feedback/admin'
import { BETA_FEEDBACK_SECTIONS, questionById, type Question } from '@/lib/beta-feedback/form'
import { formatAnswer, summarizeBetaFeedback, type ChoiceCount } from '@/lib/beta-feedback/summary'
import BetaTestersClient from './BetaTestersClient'

const card = 'rounded-xl border border-border bg-bg-elevated p-5'
const pct = (share: number) => `${Math.round(share * 100)}%`
const dateTime = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).format(new Date(iso))

function Metric({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className={card}>
      <p className="text-sm text-text-secondary">{label}</p>
      <p className="mt-2 text-3xl font-medium tracking-tight tabular-nums">{value}</p>
      <p className="mt-2 text-sm text-text-tertiary">{hint}</p>
    </div>
  )
}

function Bars({ title, answered, counts, note }: { title: string; answered: number; counts: ChoiceCount[]; note?: string }) {
  const max = Math.max(...counts.map(c => c.count), 1)
  return (
    <div className={card}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-base font-medium">{title}</h3>
        <span className="text-xs text-text-tertiary">{answered} {answered === 1 ? 'resposta' : 'respostas'}</span>
      </div>
      {note && <p className="mt-1 text-sm text-text-tertiary">{note}</p>}
      {!counts.length ? <p className="mt-4 text-sm text-text-secondary">Ninguém respondeu ainda.</p> : (
        <ul className="mt-4 space-y-3">
          {counts.map(c => (
            <li key={c.id}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span>{c.label}</span>
                <span className="shrink-0 tabular-nums text-text-secondary">{c.count} · {pct(c.share)}</span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface">
                <div className="h-full rounded-full bg-azul-destaques" style={{ width: `${(c.count / max) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const label = (id: string) => questionById(id)?.label ?? id

export default function BetaAdminView({ data }: { data: BetaAdminData }) {
  const summary = summarizeBetaFeedback(data.rows)
  const internalCount = data.rows.filter(r => r.internal).length
  const textQuestions = BETA_FEEDBACK_SECTIONS.flatMap(s => s.questions).filter((q): q is Question & { kind: 'text' } => q.kind === 'text')

  return (
    <div className="min-h-screen bg-bg text-text-primary">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-4">
          <Link href="/app" className="text-lg font-medium tracking-tight">spacenode <span className="ml-2 text-sm font-normal text-text-tertiary">grupo beta</span></Link>
          <div className="flex gap-4 text-sm text-text-secondary">
            <Link href="/admin/marketing">Administrativo</Link>
            <Link href="/app/feedback">Abrir a ficha</Link>
            <Link href="/app">Voltar ao app</Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-10 px-5 py-8">
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div>
            <p className="text-xs uppercase tracking-[0.2em] text-text-tertiary">Gestão da SpaceNode</p>
            <h1 className="mt-2 text-3xl font-medium tracking-tight">Grupo beta</h1>
            <p className="mt-2 max-w-2xl text-sm text-text-secondary">
              Quem vê a ficha de feedback em /app/feedback e o que respondeu. Só as pessoas ativadas aqui (e a equipe) enxergam a ficha; para os outros ela não existe.
            </p>
          </div>
          {data.ready && data.rows.length > 0 && (
            <a href="/api/admin/beta/export" className="rounded-lg border border-border-strong px-4 py-2 text-sm hover:bg-surface">Baixar CSV</a>
          )}
        </div>

        {!data.ready && (
          <div className={`${card} border-l-4 border-l-azul-destaques`}>
            <h2 className="text-lg font-medium">As tabelas do beta ainda não existem neste banco.</h2>
            <p className="mt-2 text-sm text-text-secondary">
              Aplique a migration <code>supabase/migrations/20261208120000_beta_feedback.sql</code>. Até lá ninguém vê a ficha e não dá para ativar pessoas.
            </p>
          </div>
        )}

        {data.ready && <BetaTestersClient testers={data.testers} />}

        {data.ready && (
          <section className="space-y-4" aria-labelledby="beta-resumo">
            <div>
              <h2 id="beta-resumo" className="text-xl font-medium tracking-tight">Resumo</h2>
              <p className="mt-1 text-sm text-text-secondary">
                {summary.responses} {summary.responses === 1 ? 'ficha' : 'fichas'} de {summary.respondents} {summary.respondents === 1 ? 'pessoa' : 'pessoas'}
                {internalCount > 0 && ` · ${internalCount} da equipe fora da conta`}.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Metric label="Fichas" value={String(summary.responses)} hint={`${summary.respondents} ${summary.respondents === 1 ? 'pessoa respondeu' : 'pessoas responderam'}`} />
              <Metric
                label="NPS"
                value={summary.nps ? String(summary.nps.score) : '—'}
                hint={summary.nps ? `${summary.nps.promoters} promotores · ${summary.nps.passives} neutros · ${summary.nps.detractors} detratores` : 'De −100 a 100.'}
              />
              <Metric
                label="Facilidade (UMUX-Lite)"
                value={summary.umux ? String(summary.umux.score) : '—'}
                hint="De 0 a 100. Acima de 68 é a média do mercado (escala do SUS)."
              />
              <Metric
                label="Faria muita falta"
                value={summary.pmf ? pct(summary.pmf.share) : '—'}
                hint="Teste de Sean Ellis: 40% ou mais indica produto que encaixou."
              />
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <Bars title={label('travas')} answered={summary.choices.travas?.answered ?? 0} counts={summary.choices.travas?.counts ?? []} note="Problemas de usabilidade, do mais citado ao menos." />
              <Bars title={label('prioridades')} answered={summary.choices.prioridades?.answered ?? 0} counts={summary.choices.prioridades?.counts ?? []} note="O que falta para produzir mais (até 3 por pessoa)." />
              <Bars title={label('fora')} answered={summary.choices.fora?.answered ?? 0} counts={summary.choices.fora?.counts ?? []} />
              <div className={card}>
                <h3 className="text-base font-medium">Notas por ferramenta</h3>
                <p className="mt-1 text-sm text-text-tertiary">Média de 1 a 5. Resultado = a imagem serviu; facilidade = chegar lá foi simples.</p>
                {!summary.tools.length ? <p className="mt-4 text-sm text-text-secondary">Ninguém avaliou ainda.</p> : (
                  <table className="mt-4 w-full text-left text-sm">
                    <thead className="text-text-tertiary"><tr><th className="py-2 font-normal">Ferramenta</th><th className="py-2 font-normal">Usaram</th><th className="py-2 font-normal">Resultado</th><th className="py-2 font-normal">Facilidade</th></tr></thead>
                    <tbody>
                      {summary.tools.map(t => (
                        <tr key={t.id} className="border-t border-border">
                          <td className="py-2.5">{t.label}</td>
                          <td className="py-2.5 tabular-nums">{t.n}</td>
                          <td className="py-2.5 tabular-nums">{t.means.resultado ?? '—'}</td>
                          <td className={`py-2.5 tabular-nums ${t.means.facilidade !== null && t.means.facilidade !== undefined && t.means.facilidade < 3 ? 'text-error' : ''}`}>{t.means.facilidade ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              <Bars title={label('tentativas')} answered={summary.choices.tentativas?.answered ?? 0} counts={summary.choices.tentativas?.counts ?? []} />
              <Bars title={label('tempo')} answered={summary.choices.tempo?.answered ?? 0} counts={summary.choices.tempo?.counts ?? []} />
              <Bars title={label('preco')} answered={summary.choices.preco?.answered ?? 0} counts={summary.choices.preco?.counts ?? []} />
              <Bars title={label('atuacao')} answered={summary.choices.atuacao?.answered ?? 0} counts={summary.choices.atuacao?.counts ?? []} />
            </div>
          </section>
        )}

        {data.ready && (
          <section className="space-y-4" aria-labelledby="beta-respostas">
            <div>
              <h2 id="beta-respostas" className="text-xl font-medium tracking-tight">Fichas</h2>
              <p className="mt-1 text-sm text-text-secondary">Da mais nova à mais antiga. Abra para ler tudo.</p>
            </div>
            {!data.rows.length ? <p className="text-sm text-text-secondary">Nenhuma ficha enviada ainda.</p> : (
              <ul className="space-y-3">
                {data.rows.map(row => {
                  const person = data.people[row.user_id]
                  const texts = textQuestions.filter(q => typeof row.answers[q.id] === 'string')
                  return (
                    <li key={row.id}>
                      <details className={`${card} group`}>
                        <summary className="flex cursor-pointer flex-wrap items-baseline justify-between gap-x-6 gap-y-1 [&::-webkit-details-marker]:hidden">
                          <span className="font-medium">
                            {person?.name || person?.email || 'Conta sem nome'}
                            {row.internal && <span className="ml-2 rounded-full border border-border px-2 py-0.5 text-xs font-normal text-text-tertiary">equipe</span>}
                          </span>
                          <span className="text-sm tabular-nums text-text-secondary">
                            {dateTime(row.created_at)} · plano {row.context?.plan ?? '—'} · {row.context?.renders_30d ?? '—'} imagens em 30 dias · NPS {typeof row.answers.nps === 'number' ? row.answers.nps : '—'}
                          </span>
                        </summary>
                        {texts.length > 0 && (
                          <div className="mt-4 space-y-3 border-l-2 border-azul-destaques pl-4">
                            {texts.map(q => (
                              <div key={q.id}>
                                <p className="text-xs text-text-tertiary">{q.label}</p>
                                <p className="mt-1 whitespace-pre-wrap text-sm">{row.answers[q.id] as string}</p>
                              </div>
                            ))}
                          </div>
                        )}
                        <dl className="mt-4 grid gap-x-8 gap-y-3 text-sm md:grid-cols-2">
                          {BETA_FEEDBACK_SECTIONS.flatMap(s => s.questions).filter(q => q.kind !== 'text').map(q => {
                            const text = formatAnswer(q, row.answers)
                            if (!text) return null
                            return (
                              <div key={q.id} className="border-t border-border pt-2">
                                <dt className="text-text-tertiary">{q.label}</dt>
                                <dd className="mt-0.5">{text}</dd>
                              </div>
                            )
                          })}
                        </dl>
                        <p className="mt-4 text-xs text-text-tertiary">{person?.email ?? ''} · ficha v{row.form_version}</p>
                      </details>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        )}
      </main>
    </div>
  )
}
