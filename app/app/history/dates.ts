'use client'

// Datas da grade do Histórico.
//
// A grade nasce no servidor (fuso UTC na Vercel) e hidrata no navegador (fuso
// de quem olha). Formatar com o fuso local já no primeiro desenho daria erro de
// hidratação perto da meia-noite — e o grupo "dezembro" do servidor viraria
// "novembro" no navegador. Então: até hidratar, tudo no fuso de São Paulo (o de
// quase todo mundo que usa o produto); depois, no fuso local — o MESMO que o
// filtro de período usa (lib/history/filters.ts).

import { useSyncExternalStore } from 'react'
import { MONTHS_PT, MONTHS_SHORT_PT } from '@/lib/history/filters'

export const SERVER_TZ = 'America/Sao_Paulo'

const subscribeNoop = () => () => {}
export function useHydrated(): boolean {
  return useSyncExternalStore(subscribeNoop, () => true, () => false)
}

/** undefined = fuso local do navegador. */
export type Zone = string | undefined

const partsCache = new Map<string, Intl.DateTimeFormat>()
function partsFmt(tz: Zone): Intl.DateTimeFormat {
  const k = tz ?? 'local'
  let f = partsCache.get(k)
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    })
    partsCache.set(k, f)
  }
  return f
}

export interface DateParts { year: number; month: number; day: number; hour: number; minute: number }

export function dateParts(iso: string, tz: Zone): DateParts | null {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return null
  const out: Record<string, number> = {}
  for (const p of partsFmt(tz).formatToParts(new Date(t))) {
    if (p.type !== 'literal') out[p.type] = Number(p.value)
  }
  return { year: out.year, month: out.month, day: out.day, hour: out.hour % 24, minute: out.minute }
}

/** 'AAAA-MM' no fuso pedido. */
export function monthKeyOf(iso: string, tz: Zone): string {
  const p = dateParts(iso, tz)
  return p ? `${p.year}-${String(p.month).padStart(2, '0')}` : '0000-00'
}

/** "4 dez · 14:32" (com o ano quando não é o ano corrente). */
export function cardDate(iso: string, tz: Zone, currentYear: number): string {
  const p = dateParts(iso, tz)
  if (!p) return ''
  const day = `${p.day} ${MONTHS_SHORT_PT[p.month - 1]}${p.year !== currentYear ? ` ${p.year}` : ''}`
  return `${day} · ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`
}

export function monthTitle(key: string): { month: string; year: string } {
  const [y, m] = key.split('-')
  return { month: MONTHS_PT[Number(m) - 1] ?? '', year: y }
}
