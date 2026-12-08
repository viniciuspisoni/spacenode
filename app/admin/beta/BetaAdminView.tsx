// Painel /admin/beta: só apresentação. page.tsx checa o staff e lê o banco;
// aqui entra tudo pronto, para a tela poder ser montada sem sessão na verificação.
// Uma aba por ficha (?ficha=geral|projeto): números, gráficos e as respostas.

import Link from 'next/link'
import type { BetaAdminData } from '@/lib/beta-feedback/admin'
import { questionIn, questionsOf, type FeedbackFormDef, type FormId, type ProjectAnswer, type Question } from '@/lib/beta-feedback/form'
import { FORM_IDS, FORMS } from '@/lib/beta-feedback/forms'
import {
  checkinIndices, countable, formatAnswer, geralIndices, summarizeForm,
  type ChoiceCount, type FeedbackRow, type FormSummary,
} from '@/lib/beta-feedback/summary'
import BetaAccessClient from './BetaAccessClient'

const card = 'rounded-xl border border-border bg-bg-elevated p-5'
const pct = (share: number) => `${Math.round(share * 100)}%`
const dateTime = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).format(new Date(iso))
const weekLabel = (monday: string) =>
  new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', timeZone: 'UTC' }).format(new Date(`${monday}T00:00:00Z`))
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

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
        <span className="text-xs text-text-tertiary">{plural(answered, 'resposta', 'respostas')}</span>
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

/** Gráfico de barras de uma pergunta de escolha da ficha. */
function ChoiceBars({ form, summary, id, note }: { form: FeedbackFormDef; summary: FormSummary; id: string; note?: string }) {
  const choice = summary.choices[id]
  return <Bars title={questionIn(form, id)?.label ?? id} answered={choice?.answered ?? 0} counts={choice?.counts ?? []} note={note} />
}

/** Média com vírgula (4,5); traço sem resposta. */
const num = (n: number | null | undefined) => (typeof n === 'number' ? n.toLocaleString('pt-BR') : '—')
const meanText = (summary: FormSummary, id: string) => num(summary.scales[id]?.mean)

function GeralSummary({ form, summary, rows }: { form: FeedbackFormDef; summary: FormSummary; rows: FeedbackRow[] }) {
  const { nps, umux, pmf } = geralIndices(form, rows)
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label="Fichas" value={String(summary.responses)} hint={`${plural(summary.respondents, 'pessoa respondeu', 'pessoas responderam')}`} />
        <Metric
          label="NPS"
          value={nps ? String(nps.score) : '—'}
          hint={nps ? `${nps.promoters} promotores · ${nps.passives} neutros · ${nps.detractors} detratores` : 'De −100 a 100.'}
        />
        <Metric label="Facilidade (UMUX-Lite)" value={umux ? String(umux.score) : '—'} hint="De 0 a 100. Acima de 68 é a média do mercado (escala do SUS)." />
        <Metric label="Faria muita falta" value={pmf ? pct(pmf.share) : '—'} hint="Teste de Sean Ellis: 40% ou mais indica produto que encaixou." />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChoiceBars form={form} summary={summary} id="travas" note="Problemas de usabilidade, do mais citado ao menos." />
        <ChoiceBars form={form} summary={summary} id="prioridades" note="O que falta para produzir mais (até 3 por pessoa)." />
        <ChoiceBars form={form} summary={summary} id="fora" />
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
                    <td className="py-2.5 tabular-nums">{num(t.means.resultado)}</td>
                    <td className={`py-2.5 tabular-nums ${typeof t.means.facilidade === 'number' && t.means.facilidade < 3 ? 'text-error' : ''}`}>{num(t.means.facilidade)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <ChoiceBars form={form} summary={summary} id="tentativas" />
        <ChoiceBars form={form} summary={summary} id="tempo" />
        <ChoiceBars form={form} summary={summary} id="preco" />
        <ChoiceBars form={form} summary={summary} id="atuacao" />
      </div>
    </>
  )
}

function CheckinSummary({ form, summary, rows }: { form: FeedbackFormDef; summary: FormSummary; rows: FeedbackRow[] }) {
  const { projects, delivered, approvedFirst, weeks } = checkinIndices(form, rows)
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label="Check-ins" value={String(summary.responses)} hint={`${plural(summary.respondents, 'pessoa', 'pessoas')} · ${plural(projects, 'projeto', 'projetos')} · ${plural(delivered, 'entrega', 'entregas')}`} />
        <Metric label="Facilidade de produzir" value={meanText(summary, 'facilidade')} hint="Média de 1 a 7 (esforço do cliente, CES). Acima de 5 é bom." />
        <Metric label="Fidelidade · coerência" value={`${meanText(summary, 'fidelidade')} · ${meanText(summary, 'coerencia')}`} hint="Médias de 1 a 5: respeito ao modelo e vistas iguais entre si." />
        <Metric label="Aprovou de primeira" value={approvedFirst ? pct(approvedFirst.share) : '—'} hint={approvedFirst ? `Entre ${plural(approvedFirst.answered, 'entrega que o cliente viu', 'entregas que o cliente viu')}.` : 'Só conta entrega que o cliente já viu.'} />
      </div>

      <div className={`${card} overflow-x-auto`}>
        <h3 className="text-base font-medium">Semana a semana</h3>
        <p className="mt-1 text-sm text-text-tertiary">Semana que começa na segunda (horário de Brasília). É aqui que aparece se a produção está ficando mais fácil.</p>
        {!weeks.length ? <p className="mt-4 text-sm text-text-secondary">Nenhum check-in ainda.</p> : (
          <table className="mt-4 w-full text-left text-sm">
            <thead className="text-text-tertiary">
              <tr>
                <th className="py-2 pr-4 font-normal">Semana de</th>
                <th className="py-2 pr-4 font-normal">Check-ins</th>
                <th className="py-2 pr-4 font-normal">Facilidade (1–7)</th>
                <th className="py-2 pr-4 font-normal">Fidelidade (1–5)</th>
                <th className="py-2 font-normal">Coerência (1–5)</th>
              </tr>
            </thead>
            <tbody>
              {weeks.map(w => (
                <tr key={w.week} className="border-t border-border tabular-nums">
                  <td className="py-2.5 pr-4">{weekLabel(w.week)}</td>
                  <td className="py-2.5 pr-4">{w.checkins}</td>
                  <td className={`py-2.5 pr-4 ${typeof w.facilidade === 'number' && w.facilidade < 4 ? 'text-error' : ''}`}>{num(w.facilidade)}</td>
                  <td className="py-2.5 pr-4">{num(w.fidelidade)}</td>
                  <td className="py-2.5">{num(w.coerencia)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChoiceBars form={form} summary={summary} id="atrasos" note="O que pesou no período, do mais citado ao menos." />
        <ChoiceBars form={form} summary={summary} id="tentativas" />
        <ChoiceBars form={form} summary={summary} id="fora" note="Só projetos entregues." />
        <ChoiceBars form={form} summary={summary} id="cliente" />
        <ChoiceBars form={form} summary={summary} id="aproveitamento" />
        <ChoiceBars form={form} summary={summary} id="horas" />
        <ChoiceBars form={form} summary={summary} id="faltou_equipe" note="Só projetos com mais de uma pessoa." />
        <ChoiceBars form={form} summary={summary} id="fase" />
      </div>
    </>
  )
}

/** A linha de resumo de cada envio na lista. */
function headline(form: FeedbackFormDef, row: FeedbackRow, teamName: string | null): string {
  const parts = [dateTime(row.created_at)]
  if (form.id === 'geral') {
    parts.push(`plano ${row.context?.plan ?? '—'}`, `${row.context?.renders_30d ?? '—'} imagens em 30 dias`, `NPS ${typeof row.answers.nps === 'number' ? row.answers.nps : '—'}`)
  } else {
    const p = row.answers.projeto as ProjectAnswer | undefined
    const fase = questionIn(form, 'fase')
    parts.push(
      p?.name ? `“${p.name}”` : 'projeto sem nome',
      fase && typeof row.answers.fase === 'string' ? formatAnswer(form, fase, row.answers).toLowerCase() : '',
      `facilidade ${typeof row.answers.facilidade === 'number' ? row.answers.facilidade : '—'}`,
    )
    if (typeof row.context?.folder_images_period === 'number') parts.push(`${row.context.folder_images_period} imagens na pasta em ${row.context.period_days ?? '—'} dias`)
    if (teamName) parts.push(teamName)
  }
  return parts.filter(Boolean).join(' · ')
}

function Responses({ form, data, rows }: { form: FeedbackFormDef; data: BetaAdminData; rows: FeedbackRow[] }) {
  const all = questionsOf(form)
  const textQuestions = all.filter((q): q is Question & { kind: 'text' } => q.kind === 'text')
  if (!rows.length) return <p className="text-sm text-text-secondary">Nenhum envio ainda.</p>
  return (
    <ul className="space-y-3">
      {rows.map(row => {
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
                  {headline(form, row, row.workspace_id ? data.teamNames[row.workspace_id] ?? null : null)}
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
                {all.filter(q => q.kind !== 'text').map(q => {
                  const text = formatAnswer(form, q, row.answers)
                  if (!text) return null
                  return (
                    <div key={q.id} className="border-t border-border pt-2">
                      <dt className="text-text-tertiary">{q.label}</dt>
                      <dd className="mt-0.5">{text}</dd>
                    </div>
                  )
                })}
              </dl>
              <p className="mt-4 text-xs text-text-tertiary">{person?.email ?? ''} · {form.name.toLowerCase()} v{row.form_version}</p>
            </details>
          </li>
        )
      })}
    </ul>
  )
}

export default function BetaAdminView({ data, formId }: { data: BetaAdminData; formId: FormId }) {
  const form = FORMS[formId]
  const rows = data.rows.filter(r => r.form === form.id)
  const summary = summarizeForm(form, data.rows)
  const internalCount = rows.length - countable(form, data.rows).length

  return (
    <div className="min-h-screen bg-bg text-text-primary">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-4">
          <Link href="/app" className="text-lg font-medium tracking-tight">spacenode <span className="ml-2 text-sm font-normal text-text-tertiary">grupo beta</span></Link>
          <div className="flex gap-4 text-sm text-text-secondary">
            <Link href="/admin/marketing">Administrativo</Link>
            <Link href="/app/feedback">Abrir as fichas</Link>
            <Link href="/app">Voltar ao app</Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-10 px-5 py-8">
        <div>
          <p className="text-xs uppercase tracking-[0.2em] text-text-tertiary">Gestão da SpaceNode</p>
          <h1 className="mt-2 text-3xl font-medium tracking-tight">Grupo beta</h1>
          <p className="mt-2 max-w-2xl text-sm text-text-secondary">
            Quem vê as fichas em /app/feedback e o que respondeu. Só as pessoas e equipes ativadas aqui (e a equipe SpaceNode) enxergam as fichas; para os outros elas não existem.
          </p>
        </div>

        {!data.ready && (
          <div className={`${card} border-l-4 border-l-azul-destaques`}>
            <h2 className="text-lg font-medium">As tabelas do beta ainda não existem neste banco.</h2>
            <p className="mt-2 text-sm text-text-secondary">
              Aplique a migration <code>supabase/migrations/20261208120000_beta_feedback.sql</code>. Até lá ninguém vê as fichas e não dá para ativar pessoas nem equipes.
            </p>
          </div>
        )}

        {data.ready && <BetaAccessClient testers={data.testers} teams={data.teams} />}

        {data.ready && (
          <section className="space-y-6" aria-labelledby="beta-resumo">
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border">
              <nav className="flex gap-6 text-sm" aria-label="Fichas">
                {FORM_IDS.map(id => {
                  const on = id === form.id
                  const n = data.rows.filter(r => r.form === id).length
                  return (
                    <Link
                      key={id}
                      href={`/admin/beta?ficha=${id}`}
                      aria-current={on ? 'page' : undefined}
                      className={`-mb-px border-b-2 pb-3 ${on ? 'border-text-primary font-medium text-text-primary' : 'border-transparent text-text-secondary hover:text-text-primary'}`}
                    >
                      {FORMS[id].name} <span className="tabular-nums text-text-tertiary">{n}</span>
                    </Link>
                  )
                })}
              </nav>
              {rows.length > 0 && (
                <a href={`/api/admin/beta/export?ficha=${form.id}`} className="mb-2 rounded-lg border border-border-strong px-4 py-2 text-sm hover:bg-surface">Baixar CSV</a>
              )}
            </div>

            <div>
              <h2 id="beta-resumo" className="text-xl font-medium tracking-tight">{form.name}</h2>
              <p className="mt-1 text-sm text-text-secondary">
                {plural(summary.responses, form.id === 'projeto' ? 'check-in' : 'ficha', form.id === 'projeto' ? 'check-ins' : 'fichas')} de {plural(summary.respondents, 'pessoa', 'pessoas')}
                {internalCount > 0 && ` · ${internalCount} da equipe SpaceNode fora da conta`}.
              </p>
            </div>

            {form.id === 'geral'
              ? <GeralSummary form={form} summary={summary} rows={data.rows} />
              : <CheckinSummary form={form} summary={summary} rows={data.rows} />}
          </section>
        )}

        {data.ready && (
          <section className="space-y-4" aria-labelledby="beta-respostas">
            <div>
              <h2 id="beta-respostas" className="text-xl font-medium tracking-tight">Respostas</h2>
              <p className="mt-1 text-sm text-text-secondary">Da mais nova à mais antiga. Abra para ler tudo.</p>
            </div>
            <Responses form={form} data={data} rows={rows} />
          </section>
        )}
      </main>
    </div>
  )
}
