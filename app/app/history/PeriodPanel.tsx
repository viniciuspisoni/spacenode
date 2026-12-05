'use client'

// Filtro de período do Histórico: atalhos, ano → mês → dia e um intervalo
// livre. Ano, mês e dia vazios aparecem apagados — as contagens vêm de
// /api/history/periods no mesmo recorte da grade (todos os filtros menos o
// próprio período), no fuso de quem olha.

import { useState } from 'react'
import {
  MONTHS_PT, MONTHS_SHORT_PT, monthGrid, parseDayKey, rollupDays, samePeriod,
  type PeriodSel,
} from '@/lib/history/filters'
import type { PeriodCounts } from './useHistoryList'
import s from './history.module.css'

const WEEKDAYS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S']
const WEEKDAY_NAMES = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']
const pad = (n: number) => String(n).padStart(2, '0')
const fmt = (n: number) => n.toLocaleString('pt-BR')

export interface Today { year: number; month: number; day: number }

function selYear(v: PeriodSel): number | null {
  return v.kind === 'year' || v.kind === 'month' || v.kind === 'day' ? v.year : null
}
function selMonth(v: PeriodSel): number | null {
  return v.kind === 'month' || v.kind === 'day' ? v.month : null
}

export function PeriodPanel({
  value, onChange, counts, loading, error, onRetry, noun, today,
}: {
  value: PeriodSel
  onChange: (sel: PeriodSel) => void
  counts: PeriodCounts | null
  loading: boolean
  error: boolean
  onRetry: () => void
  /** [singular, plural] — "render", "renders". */
  noun: [string, string]
  today: Today
}) {
  const todayKey = `${today.year}-${pad(today.month)}-${pad(today.day)}`
  const days = counts?.days ?? {}
  const known = !!counts
  const { years: yearMap, months: monthMap } = rollupDays(days)

  const years = Array.from(yearMap.keys()).sort((a, b) => b - a)
  if (years.length === 0) years.push(today.year)

  const [viewYearPick, setViewYear] = useState<number | null>(() => selYear(value))
  const [viewMonthPick, setViewMonth] = useState<number | null>(() => selMonth(value))
  const viewYear = viewYearPick ?? years[0]

  const monthCount = (m: number) => monthMap.get(`${viewYear}-${pad(m)}`) ?? 0
  const latestMonthWithContent = [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1].find(m => monthCount(m) > 0) ?? null
  const viewMonth = viewMonthPick
    ?? latestMonthWithContent
    ?? (viewYear === today.year ? today.month : 12)

  const [start, setStart] = useState(value.kind === 'range' ? value.start : '')
  const [end, setEnd] = useState(value.kind === 'range' ? value.end : '')
  const startOk = !!parseDayKey(start)
  const endOk = !end || !!parseDayKey(end)

  const shortcuts: Array<{ label: string; sel: PeriodSel }> = [
    { label: 'Tudo', sel: { kind: 'all' } },
    { label: 'Hoje', sel: { kind: 'last', days: 1 } },
    { label: 'Últimos 7 dias', sel: { kind: 'last', days: 7 } },
    { label: 'Últimos 30 dias', sel: { kind: 'last', days: 30 } },
    { label: 'Este mês', sel: { kind: 'month', year: today.year, month: today.month } },
    { label: 'Este ano', sel: { kind: 'year', year: today.year } },
  ]

  const countLabel = (n: number) => `${fmt(n)} ${n === 1 ? noun[0] : noun[1]}`

  return (
    <div className={s.panel} role="region" aria-label="Período">
      <div className={s.panelRow}>
        <span className={s.panelLabel}>Atalhos</span>
        {shortcuts.map(o => (
          <button
            key={o.label}
            type="button"
            className={s.choice}
            aria-pressed={samePeriod(value, o.sel)}
            onClick={() => onChange(o.sel)}
          >
            {o.label}
          </button>
        ))}
      </div>

      <div className={s.periodGrid}>
        {/* ── Ano ── */}
        <div className={s.periodCol}>
          <p className={s.eyebrow}>Ano</p>
          <ul className={s.years}>
            {years.map(y => (
              <li key={y}>
                <button
                  type="button"
                  className={s.yearBtn}
                  aria-pressed={value.kind === 'year' && value.year === y}
                  data-viewing={viewYear === y}
                  onClick={() => { setViewYear(y); setViewMonth(null); onChange({ kind: 'year', year: y }) }}
                >
                  {y}
                  <small>{known ? fmt(yearMap.get(y) ?? 0) : '…'}</small>
                </button>
              </li>
            ))}
          </ul>
        </div>

        {/* ── Mês ── */}
        <div className={s.periodCol}>
          <p className={s.eyebrow}>Mês · {viewYear}</p>
          <div className={s.months}>
            {MONTHS_SHORT_PT.map((label, i) => {
              const m = i + 1
              const n = monthCount(m)
              const empty = known && n === 0
              const pressed = value.kind === 'month' && value.year === viewYear && value.month === m
              return (
                <button
                  key={label}
                  type="button"
                  className={s.monthBtn}
                  disabled={empty}
                  aria-pressed={pressed}
                  data-viewing={!pressed && viewMonth === m}
                  aria-label={`${MONTHS_PT[i]} de ${viewYear}${known ? `, ${countLabel(n)}` : ''}`}
                  onClick={() => { setViewYear(viewYear); setViewMonth(m); onChange({ kind: 'month', year: viewYear, month: m }) }}
                >
                  <strong>{label}</strong>
                  <span>{known ? fmt(n) : '…'}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* ── Dia ── */}
        <div className={s.periodCol}>
          <p className={s.eyebrow}>Dia · {MONTHS_PT[viewMonth - 1]} de {viewYear}</p>
          <table className={s.calendar}>
            <thead>
              <tr>
                {WEEKDAYS.map((d, i) => <th key={i} scope="col" abbr={WEEKDAY_NAMES[i]}>{d}</th>)}
              </tr>
            </thead>
            <tbody>
              {monthGrid(viewYear, viewMonth).map((week, wi) => (
                <tr key={wi}>
                  {week.map((d, di) => {
                    if (d === null) return <td key={di} />
                    const key = `${viewYear}-${pad(viewMonth)}-${pad(d)}`
                    const n = days[key] ?? 0
                    const empty = known && n === 0
                    return (
                      <td key={di}>
                        <button
                          type="button"
                          className={s.dayBtn}
                          disabled={empty}
                          data-today={key === todayKey}
                          aria-pressed={value.kind === 'day' && value.year === viewYear && value.month === viewMonth && value.day === d}
                          aria-label={`${d} de ${MONTHS_PT[viewMonth - 1]} de ${viewYear}${known ? `, ${countLabel(n)}` : ''}`}
                          title={known && n > 0 ? countLabel(n) : undefined}
                          onClick={() => onChange({ kind: 'day', year: viewYear, month: viewMonth, day: d })}
                        >
                          {d}
                        </button>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className={s.panelRow}>
        <span className={s.panelLabel}>Intervalo</span>
        <label className={s.panelHint} htmlFor="hist-range-start">De</label>
        <input
          id="hist-range-start"
          type="date"
          className={s.dateInput}
          value={start}
          max={todayKey}
          onChange={e => setStart(e.target.value)}
        />
        <label className={s.panelHint} htmlFor="hist-range-end">até</label>
        <input
          id="hist-range-end"
          type="date"
          className={s.dateInput}
          value={end}
          min={start || undefined}
          max={todayKey}
          onChange={e => setEnd(e.target.value)}
        />
        <button
          type="button"
          className={`${s.pill} ${s.pillSolid}`}
          disabled={!startOk || !endOk}
          onClick={() => onChange({ kind: 'range', start, end: end || todayKey })}
        >
          Aplicar
        </button>
        {loading && <span className={s.panelHint}>Contando…</span>}
        {error && (
          <span className={s.panelHint}>
            Não deu para contar por data.{' '}
            <button type="button" className={s.linkBtn} onClick={onRetry}>Tentar de novo</button>
          </span>
        )}
        {counts?.partial && (
          <span className={s.panelHint}>Contagens aproximadas: o recorte é grande demais para contar dia a dia.</span>
        )}
      </div>
    </div>
  )
}
