// Equipe 3.0 · consumo do escritório. Funções puras (client-safe): a página lê
// as linhas da view workspace_usage_monthly e isto resume por mês, pessoa e
// ferramenta, calcula até quando o saldo dura e monta o CSV do mês.
//
// Meses no fuso de Brasília, chave 'AAAA-MM' (igual à view). O Brasil não tem
// horário de verão desde 2019, então UTC−3 fixo basta.

import { TEAM_TOOLS, type TeamTool, isTeamTool } from './tools'

const BRT_OFFSET_MS = 3 * 60 * 60 * 1000
const MONTHS_LONG = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

export interface UsageRow {
  user_id: string
  month: string
  tool: string
  images: number
  nodes: number
}

export interface Amount { images: number; nodes: number }

export interface MonthUsage extends Amount {
  month: string
  byTool: Record<TeamTool, Amount>
  byUser: Record<string, Amount>
}

export const MONTH_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])$/

export function isMonthKey(v: unknown): v is string {
  return typeof v === 'string' && MONTH_KEY_RE.test(v)
}

/** Mês (AAAA-MM) de um instante, no fuso de Brasília. */
export function monthKeyBRT(d: Date): string {
  return new Date(d.getTime() - BRT_OFFSET_MS).toISOString().slice(0, 7)
}

/** Os últimos `n` meses até o de `now`, do mais antigo para o mais novo. */
export function lastMonths(n: number, now = new Date()): string[] {
  const [y, m] = monthKeyBRT(now).split('-').map(Number)
  const out: string[] = []
  for (let i = n - 1; i >= 0; i--) {
    const idx = y * 12 + (m - 1) - i
    out.push(`${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`)
  }
  return out
}

/** Início e fim (exclusivo) de um mês BRT, em ISO UTC. */
export function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number)
  const from = new Date(Date.UTC(y, m - 1, 1) + BRT_OFFSET_MS)
  const to = new Date(Date.UTC(y, m, 1) + BRT_OFFSET_MS)
  return { from: from.toISOString(), to: to.toISOString() }
}

export function monthLabel(month: string, style: 'long' | 'short' = 'long'): string {
  const [y, m] = month.split('-').map(Number)
  if (!y || !m) return month
  return style === 'long' ? `${MONTHS_LONG[m - 1]} de ${y}` : `${MONTHS_SHORT[m - 1]}`
}

function emptyTools(): Record<TeamTool, Amount> {
  return Object.fromEntries(TEAM_TOOLS.map(t => [t, { images: 0, nodes: 0 }])) as Record<TeamTool, Amount>
}

/** Resume as linhas da view nos meses pedidos (meses sem linha saem zerados). */
export function summarizeUsage(rows: UsageRow[], months: string[]): MonthUsage[] {
  const byMonth = new Map<string, MonthUsage>(
    months.map(month => [month, { month, images: 0, nodes: 0, byTool: emptyTools(), byUser: {} }]),
  )
  for (const r of rows) {
    const mu = byMonth.get(r.month)
    if (!mu) continue
    const images = Number(r.images) || 0
    const nodes = Number(r.nodes) || 0
    mu.images += images
    mu.nodes += nodes
    const tool: TeamTool = isTeamTool(r.tool) ? r.tool : 'renderizar'
    mu.byTool[tool].images += images
    mu.byTool[tool].nodes += nodes
    const u = (mu.byUser[r.user_id] ??= { images: 0, nodes: 0 })
    u.images += images
    u.nodes += nodes
  }
  return months.map(m => byMonth.get(m)!)
}

/**
 * Até quando o saldo dura no ritmo recente: (nodes do mês passado + deste mês)
 * divididos pelos dias corridos nesse intervalo. null sem consumo (não há ritmo
 * para projetar) ou sem saldo.
 */
export function projectDaysLeft(
  balance: number,
  prevMonthNodes: number,
  thisMonthNodes: number,
  now = new Date(),
): number | null {
  if (balance <= 0) return null
  const local = new Date(now.getTime() - BRT_OFFSET_MS)
  const dayOfMonth = local.getUTCDate()
  const daysInPrev = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 0)).getUTCDate()
  const spent = Math.max(0, prevMonthNodes) + Math.max(0, thisMonthNodes)
  if (spent <= 0) return null
  const perDay = spent / (daysInPrev + dayOfMonth)
  return Math.max(0, Math.floor(balance / perDay))
}

// ── Período do mural ────────────────────────────────────────────────────────

export const FEED_PERIODS = ['7d', '30d', 'mes', 'tudo'] as const
export type FeedPeriod = typeof FEED_PERIODS[number]
export const FEED_PERIOD_LABELS: Record<FeedPeriod, string> = {
  '7d': '7 dias', '30d': '30 dias', mes: 'Este mês', tudo: 'Tudo',
}

export function isFeedPeriod(v: unknown): v is FeedPeriod {
  return typeof v === 'string' && (FEED_PERIODS as readonly string[]).includes(v)
}

/** Início do período (ISO UTC) ou null em 'tudo'. */
export function feedPeriodFrom(p: FeedPeriod, now = new Date()): string | null {
  if (p === '7d') return new Date(now.getTime() - 7 * 864e5).toISOString()
  if (p === '30d') return new Date(now.getTime() - 30 * 864e5).toISOString()
  if (p === 'mes') return monthBounds(monthKeyBRT(now)).from
  return null
}

/** Barra relativa ao maior valor da série (0–1). */
export function shareOf(value: number, max: number): number {
  return max > 0 ? Math.min(1, Math.max(0, value / max)) : 0
}

// ── CSV ─────────────────────────────────────────────────────────────────────
// Ponto e vírgula e BOM: é o que o Excel em português abre direto em colunas.

function csvCell(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? '' : String(v)
  // Fórmula no começo vira texto (CSV injection no Excel/Sheets).
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export function toCsv(rows: Array<Array<string | number | null | undefined>>): string {
  return '\uFEFF' + rows.map(r => r.map(csvCell).join(';')).join('\r\n') + '\r\n'
}

/** Data e hora no fuso de Brasília, como o escritório lê. */
export function brtDateTime(iso: string): string {
  const d = new Date(Date.parse(iso) - BRT_OFFSET_MS)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`
}
