// Retrospectiva do ano no dashboard (cartões no estilo "Wrapped"). Função pura: a rota
// /api/users/me/retrospectiva busca as linhas e isto resume. Conta só renders concluídos.
// Datas no fuso de Brasília, fixo em UTC−3 (o Brasil não tem horário de verão desde 2019).

export const RETRO_YEAR = 2026
/** Depois disso a retrospectiva de 2026 some do dashboard (nem abre sozinha, nem pelo link). */
export const RETRO_UNTIL = '2027-02-01T03:00:00.000Z'
/** Com menos que isso não há o que contar. */
export const RETRO_MIN_RENDERS = 3
export const RETRO_MOSAIC = 9

const BRT_OFFSET_MS = 3 * 60 * 60 * 1000

export type RetroTool = 'renderizar' | 'ampliar' | 'animar' | 'apresentar'

/** Ambients que as rotas do Apresentar gravam em `renders` (planta humanizada,
 *  isométrica, prancha/carrossel e moodboard · <ambiente>). */
const APRESENTAR = /^(planta humanizada|isométrica|prancha|moodboard)/

export interface RetroRow {
  created_at: string
  ambient: string | null
  cost_credits: number | null
  output_url: string | null
}

export interface Retrospectiva {
  year: number
  total: number
  nodes: number
  tools: Record<RetroTool, number>
  /** Imagens por mês, de janeiro (0) a dezembro (11). */
  months: number[]
  topMonth: number | null
  topDay: { date: string; count: number } | null
  /** Primeira imagem da conta (de qualquer ano), para o cartão "onde tudo começou". */
  first: { created_at: string; url: string } | null
  /** Até RETRO_MOSAIC imagens espalhadas pelo ano, da mais antiga para a mais nova. */
  mosaic: string[]
}

/** Ainda dentro do prazo em que a retrospectiva aparece no dashboard. */
export function isRetroLive(now: number = Date.now()): boolean {
  return now < Date.parse(RETRO_UNTIL)
}

export function retroStart(year = RETRO_YEAR): string {
  return new Date(Date.UTC(year, 0, 1) + BRT_OFFSET_MS).toISOString()
}

/** Data local (Brasília) no formato AAAA-MM-DD. */
export function brtDate(iso: string): string {
  return new Date(Date.parse(iso) - BRT_OFFSET_MS).toISOString().slice(0, 10)
}

export function toolOf(ambient: string | null): RetroTool {
  if (ambient === 'upscale') return 'ampliar'
  if (ambient === 'video') return 'animar'
  if (ambient && APRESENTAR.test(ambient)) return 'apresentar'
  return 'renderizar'
}

/** Imagem que dá para mostrar: render concluído com saída, fora o Ampliar (pode ser 8K),
 *  o vídeo (a saída é MP4) e as peças do Apresentar (prancha e moodboard não são cena). */
export function isShowable(row: Pick<RetroRow, 'ambient' | 'output_url'>): boolean {
  return !!row.output_url && toolOf(row.ambient) === 'renderizar'
}

/** Escolhe `n` itens espalhados por igual, sempre com o primeiro e o último. */
export function spread<T>(items: T[], n: number): T[] {
  if (items.length <= n) return items.slice()
  if (n <= 1) return items.slice(-1)
  const out: T[] = []
  for (let i = 0; i < n; i++) out.push(items[Math.round((i * (items.length - 1)) / (n - 1))])
  return out
}

/**
 * Resume as linhas do ano (concluídas, de qualquer ordem) e a primeira imagem da conta.
 * Linhas fora do ano são ignoradas.
 */
export function computeRetrospectiva(rows: RetroRow[], first: RetroRow | null, year = RETRO_YEAR): Retrospectiva {
  const yearRows = rows
    .filter(r => brtDate(r.created_at).startsWith(`${year}-`))
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))

  const tools: Record<RetroTool, number> = { renderizar: 0, ampliar: 0, animar: 0, apresentar: 0 }
  const months = Array.from({ length: 12 }, () => 0)
  const days = new Map<string, number>()
  let nodes = 0

  for (const r of yearRows) {
    tools[toolOf(r.ambient)]++
    const date = brtDate(r.created_at)
    months[Number(date.slice(5, 7)) - 1]++
    days.set(date, (days.get(date) ?? 0) + 1)
    nodes += Math.max(0, r.cost_credits ?? 0)
  }

  // Empate fica com o mais recente: é o que a pessoa lembra.
  let topMonth: number | null = null
  months.forEach((count, i) => { if (count > 0 && (topMonth === null || count >= months[topMonth])) topMonth = i })

  let topDay: Retrospectiva['topDay'] = null
  for (const [date, count] of days) {
    if (!topDay || count > topDay.count || (count === topDay.count && date > topDay.date)) topDay = { date, count }
  }

  return {
    year,
    total: yearRows.length,
    nodes,
    tools,
    months,
    topMonth,
    topDay,
    first: first && first.output_url && isShowable(first) ? { created_at: first.created_at, url: first.output_url } : null,
    mosaic: spread(yearRows.filter(isShowable).map(r => r.output_url!), RETRO_MOSAIC),
  }
}
