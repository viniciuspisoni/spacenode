'use client'

// Consumo do escritório: 12 meses em barras (o mês escolhido em azul) e, ao
// lado, o mês aberto por ferramenta e por pessoa, com o CSV do mês para repassar
// o custo por projeto (a planilha traz a pasta do Histórico de cada imagem).

import { useState } from 'react'
import { TEAM_TOOLS, TEAM_TOOL_LABELS } from '@/lib/equipe/tools'
import { monthLabel, shareOf, type MonthUsage } from '@/lib/equipe/usage'
import styles from '../Equipe.module.css'
import { num, plural } from './format'

export default function UsagePanel({ months, names }: {
  months: MonthUsage[]
  names: Record<string, string>
}) {
  const [sel, setSel] = useState(months.length - 1)
  const m = months[sel]
  const max = Math.max(...months.map(x => x.nodes), 1)

  const tools = TEAM_TOOLS
    .map(t => ({ id: t, label: TEAM_TOOL_LABELS[t], ...m.byTool[t] }))
    .filter(t => t.images > 0)
    .sort((a, b) => b.nodes - a.nodes)
  const people = Object.entries(m.byUser)
    .map(([userId, a]) => ({ userId, label: names[userId] ?? 'Ex-membro', ...a }))
    .sort((a, b) => b.nodes - a.nodes)
  const toolMax = Math.max(...tools.map(t => t.nodes), 1)
  const personMax = Math.max(...people.map(p => p.nodes), 1)

  return (
    <div className={styles.usage}>
      <div>
        <div className={styles.chart} role="group" aria-label="Nodes por mês">
          {months.map((x, i) => {
            const h = `${Math.round(shareOf(x.nodes, max) * 100)}%`
            return (
              <button key={x.month} type="button" className={styles.bar} aria-pressed={i === sel}
                aria-label={`${monthLabel(x.month)}: ${num(x.nodes)} nodes`} onClick={() => setSel(i)}
                style={{ ['--h' as string]: h }}>
                <span className={styles.barValue}>{num(x.nodes)}</span>
                <span className={styles.barFill} style={{ height: h }} />
              </button>
            )
          })}
        </div>
        <div className={styles.months} aria-hidden="true">
          {months.map((x, i) => (
            <span key={x.month} className={i === sel ? styles.monthOn : undefined}>{monthLabel(x.month, 'short')}</span>
          ))}
        </div>
        <div className={styles.usageTotal}>
          <strong>{num(m.nodes)}</strong>
          <span>nodes em {monthLabel(m.month)} · {plural(m.images, 'imagem', 'imagens')}</span>
        </div>
        <p style={{ marginTop: 24 }}>
          <a className={styles.linkCta} href={`/api/workspaces/usage?mes=${m.month}`} download>
            Baixar a planilha de {monthLabel(m.month)} <span aria-hidden="true">↓</span>
          </a>
        </p>
        <p className={styles.note} style={{ marginTop: 10, fontSize: 13 }}>
          Uma linha por imagem, com pessoa, ferramenta, nodes e a pasta do Histórico. Abre direto no Excel.
        </p>
      </div>

      <div>
        <p className={styles.eyebrow}>Por ferramenta</p>
        {tools.length === 0
          ? <p className={styles.note} style={{ marginTop: 14 }}>Nada gerado neste mês.</p>
          : (
            <ul className={styles.breakdown}>
              {tools.map(t => (
                <li key={t.id} className={styles.bRow}>
                  <div className={styles.bTop}><span>{t.label}</span><small>{num(t.nodes)} nodes · {plural(t.images, 'imagem', 'imagens')}</small></div>
                  <div className={styles.bTrack}><div className={styles.bFill} style={{ width: `${Math.round(shareOf(t.nodes, toolMax) * 100)}%` }} /></div>
                </li>
              ))}
            </ul>
          )}
        <p className={styles.eyebrow}>Por pessoa</p>
        {people.length === 0
          ? <p className={styles.note} style={{ marginTop: 14 }}>Ninguém gerou neste mês.</p>
          : (
            <ul className={styles.breakdown}>
              {people.map(p => (
                <li key={p.userId} className={styles.bRow}>
                  <div className={styles.bTop}><span>{p.label}</span><small>{num(p.nodes)} nodes · {plural(p.images, 'imagem', 'imagens')}</small></div>
                  <div className={styles.bTrack}><div className={styles.bFill} style={{ width: `${Math.round(shareOf(p.nodes, personMax) * 100)}%` }} /></div>
                </li>
              ))}
            </ul>
          )}
      </div>
    </div>
  )
}
