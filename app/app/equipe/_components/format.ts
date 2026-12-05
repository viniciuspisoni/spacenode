// Formatação da tela Equipe (client-safe). Datas no fuso de Brasília: o
// servidor roda em UTC e, sem o fuso, a data virava o dia seguinte às 21h.

const TZ = 'America/Sao_Paulo'

export const num = (n: number) => n.toLocaleString('pt-BR')

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', timeZone: TZ }).format(d)
}

/** "agora", "há 12 min", "há 3 h", "ontem", "3 de dez." */
export function relTime(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '—'
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return '—'
  const min = Math.floor((now - t) / 60000)
  if (min < 1) return 'agora'
  if (min < 60) return `há ${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `há ${h} h`
  if (h < 48) return 'ontem'
  return shortDate(iso)
}

export function firstName(name: string): string {
  const n = name.trim()
  if (!n) return name
  if (n.includes('@')) return n.split('@')[0]
  return n.split(/\s+/)[0]
}

export const ROLE_LABEL: Record<'owner' | 'admin' | 'member', string> = {
  owner: 'Dono', admin: 'Admin', member: 'Membro',
}

export function plural(n: number, one: string, many: string): string {
  return `${num(n)} ${n === 1 ? one : many}`
}
