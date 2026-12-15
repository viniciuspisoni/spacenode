// scripts/bakeoff/lib/budget.ts
//
// Contador de custo acumulado do bake-off, com parada no teto (spec §4.4:
// US$ 80, rígido). O livro fica em bakeoff-output/ledger.json e vale para
// TODAS as rodadas (fumaça, completa, 4K) — rodar de novo não zera a conta.
//
// Regra: toda chamada paga RESERVA o custo estimado antes de sair. Se a
// reserva não cabe no teto, a chamada não é feita e o script para. Depois da
// chamada a reserva vira o custo real (quando o fornecedor informa) ou fica a
// estimativa, marcada como tal.

import path from 'node:path'
import { OUTPUT_ROOT, readJson, writeJson } from './env'

export const HARD_CAP_USD = 80

export interface LedgerEntry {
  at: string
  run: string
  kind: 'generation' | 'audit'
  engine: string | null
  caseId: string
  usd: number
  /** 'provider' = calculado do uso que o fornecedor devolveu; 'estimate' = tabela. */
  source: 'provider' | 'estimate'
  note?: string
}

interface LedgerFile { capUsd: number; entries: LedgerEntry[] }

export class BudgetExceededError extends Error {
  constructor(readonly spent: number, readonly wanted: number, readonly cap: number) {
    super(`bake-off: teto de US$ ${cap.toFixed(2)} atingido (gasto US$ ${spent.toFixed(2)}, próxima chamada ~US$ ${wanted.toFixed(3)}). Parando.`)
    this.name = 'BudgetExceededError'
  }
}

export class Budget {
  private readonly file = path.join(OUTPUT_ROOT, 'ledger.json')
  private entries: LedgerEntry[]
  private reserved = 0
  readonly cap: number

  /** `cap` só pode BAIXAR o teto da spec, nunca subir. */
  constructor(cap?: number) {
    this.cap = Math.min(HARD_CAP_USD, cap !== undefined && Number.isFinite(cap) && cap > 0 ? cap : HARD_CAP_USD)
    this.entries = readJson<LedgerFile>(this.file)?.entries ?? []
  }

  get spent(): number {
    return this.entries.reduce((sum, e) => sum + e.usd, 0)
  }

  /** Lança BudgetExceededError se a chamada não cabe. Síncrono de propósito:
   *  as raias de fornecedor rodam em paralelo e não podem furar o teto juntas. */
  reserve(usd: number): () => void {
    if (this.spent + this.reserved + usd > this.cap) throw new BudgetExceededError(this.spent + this.reserved, usd, this.cap)
    this.reserved += usd
    let released = false
    return () => { if (!released) { released = true; this.reserved -= usd } }
  }

  record(entry: Omit<LedgerEntry, 'at'>): void {
    this.entries.push({ at: new Date().toISOString(), ...entry, usd: Math.round(entry.usd * 1e5) / 1e5 })
    writeJson(this.file, { capUsd: HARD_CAP_USD, entries: this.entries } satisfies LedgerFile)
  }

  summary(run?: string): { spent: number; cap: number; calls: number; estimated: number } {
    const rows = run ? this.entries.filter(e => e.run === run) : this.entries
    return {
      spent: rows.reduce((s, e) => s + e.usd, 0),
      cap: this.cap,
      calls: rows.length,
      estimated: rows.filter(e => e.source === 'estimate').length,
    }
  }
}
