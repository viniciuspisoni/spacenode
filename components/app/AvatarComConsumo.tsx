'use client'

// Avatar com anel de consumo no rodapé da Sidebar.
// SVG: 2 círculos (track + arc dinâmico via stroke-dasharray).
// Cor por estado: saudável (neutro) / atenção / crítico / zerado.
// Click → popover com mini-chart de uso, projeção, links pra planos/avulso.
// Visual do 3.0: estilos em Sidebar.module.css (os tokens --sb-* vêm da barra).

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { getBalanceState, BALANCE_COLORS, type BalanceState } from '@/lib/spaces/balance'
import type { PlanId } from '@/lib/plans'
import { getPlanDisplayName } from '@/lib/plan-display'
import { graceDaysLeft } from '@/lib/billing/nodes'
import { SharpSvg } from '@/components/brand/SharpSvg'
import styles from './Sidebar.module.css'

interface Props {
  userName:   string
  userAvatar: string | null
  expanded:   boolean
  // saldo carregado do server pra primeira render (sem flicker)
  initialPlanBalance: number
  initialPlanTotal:   number
  /** Nodes extras (avulsos; 12 meses desde a regra de dezembro/2026). */
  initialExtraBalance: number
  initialPlanId:      PlanId
}

const RADIUS         = 18
const CIRCUMFERENCE  = 2 * Math.PI * RADIUS  // ~113.10

const nf = new Intl.NumberFormat('pt-BR')

/** Saudável é neutro (segue o tema); aviso e erro usam a cor semântica só no apoio. */
function stateColor(state: BalanceState): string {
  return state === 'saudavel' ? 'var(--sb-ring)' : BALANCE_COLORS[state]
}

export function AvatarComConsumo({
  userName, userAvatar, expanded,
  initialPlanBalance, initialPlanTotal, initialExtraBalance, initialPlanId,
}: Props) {
  const [open, setOpen] = useState(false)
  const [planBalance, setPlanBalance]   = useState(initialPlanBalance)
  const [planTotal, setPlanTotal]       = useState(initialPlanTotal)
  const [extraBalance, setExtraBalance] = useState(initialExtraBalance)
  const [planId, setPlanId]             = useState<PlanId>(initialPlanId)
  // Preenchido só depois de um cancelamento: prazo em que o saldo acumulado
  // ainda pode ser gasto (o fim, ou 90 dias para assinaturas antigas). Chega do /api/users/me/balance, não do
  // server render (o popover só abre depois do primeiro refresh).
  const [nodesExpireAt, setNodesExpireAt] = useState<string | null>(null)
  const [usageDays, setUsageDays]       = useState<{ day: string; nodes: number }[]>([])
  const [avgPerDay, setAvgPerDay]       = useState<number>(0)
  const popoverRef = useRef<HTMLDivElement | null>(null)

  const state = getBalanceState(planBalance, planTotal)
  const ratio = planTotal > 0 ? Math.max(0, Math.min(1, planBalance / planTotal)) : 0
  const arcLen = CIRCUMFERENCE * ratio

  const initials = userName.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase()
  const showUpgradePill = state === 'atencao' || state === 'critico'

  // Refresh on open + at most 1x per minute
  useEffect(() => {
    if (!open) return
    let cancelled = false
    Promise.all([
      fetch('/api/users/me/balance').then(r => r.ok ? r.json() : null),
      fetch('/api/users/me/usage').then(r => r.ok ? r.json() : null),
    ]).then(([bal, usage]) => {
      if (cancelled) return
      if (bal) {
        setPlanBalance(bal.plan_balance ?? 0)
        setPlanTotal(bal.plan_total ?? 0)
        setExtraBalance(bal.extra_balance ?? 0)
        setNodesExpireAt(bal.nodes_expire_at ?? null)
        if (bal.plan_id) setPlanId(bal.plan_id as PlanId)
      }
      if (usage) {
        setUsageDays(usage.days ?? [])
        setAvgPerDay(usage.avg_per_day ?? 0)
      }
    })
    return () => { cancelled = true }
  }, [open])

  // Click outside fecha popover
  useEffect(() => {
    if (!open) return
    function onDoc(e: MouseEvent) {
      if (!popoverRef.current?.contains(e.target as Node)) setOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const daysUntilEmpty =
    avgPerDay > 0 && planBalance > 0 ? Math.ceil(planBalance / avgPerDay) : null

  return (
    <div className={styles.user} ref={popoverRef}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className={styles.userBtn}
        aria-expanded={open && expanded}
        aria-label={`${userName}: ${nf.format(planBalance + extraBalance)} nodes. Ver saldo`}
      >
        <span className={styles.ringBox}>
          <AvatarRing
            state={state}
            ratio={ratio}
            arcLen={arcLen}
            noQuota={planTotal <= 0}
            userAvatar={userAvatar}
            initials={initials}
          />
        </span>
        <span className={`${styles.userText} ${styles.reveal}`} aria-hidden>
          <span className={styles.userName}>{userName}</span>
          <span className={styles.userNodes}>
            <strong>{nf.format(planBalance + extraBalance)}</strong> nodes
          </span>
        </span>
        {showUpgradePill && expanded && (
          <UpgradePill state={state} />
        )}
      </button>

      {open && expanded && (
        <BalancePopover
          planId={planId}
          planBalance={planBalance}
          planTotal={planTotal}
          extraBalance={extraBalance}
          graceDays={graceDaysLeft(nodesExpireAt)}
          state={state}
          daysUntilEmpty={daysUntilEmpty}
          usageDays={usageDays}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  )
}

// ── Ring SVG ──────────────────────────────────────────────────

function AvatarRing({ state, ratio, arcLen, noQuota, userAvatar, initials }: {
  state:      BalanceState
  ratio:      number
  arcLen:     number
  noQuota:    boolean
  userAvatar: string | null
  initials:   string
}) {
  const color = stateColor(state)
  const showDot = !noQuota && state !== 'zerado' && ratio > 0.001
  // "Node" na ponta do arco — começa às 12h, sentido horário.
  const angle = 2 * Math.PI * Math.min(1, ratio)
  const dotX = 21 + RADIUS * Math.sin(angle)
  const dotY = 21 - RADIUS * Math.cos(angle)
  return (
    <span style={{ position: 'relative', display: 'block', width: 42, height: 42, flexShrink: 0 }}>
      <SharpSvg width={42} height={42} viewBox="0 0 42 42" style={{ overflow: 'visible' }} aria-hidden>
        {/* trilho: o filete da barra */}
        <circle cx="21" cy="21" r={RADIUS}
          fill="none"
          stroke="var(--sb-line)"
          strokeWidth="2" />
        {!noQuota && (
          <>
            <circle cx="21" cy="21" r={RADIUS}
              fill="none"
              stroke={color}
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={`${arcLen} ${CIRCUMFERENCE - arcLen}`}
              transform="rotate(-90 21 21)"
              style={{ transition: 'stroke-dasharray 600ms ease-out, stroke 300ms' }} />
            {showDot && (
              <circle cx={dotX} cy={dotY} r="2.75"
                fill={color}
                stroke="var(--sb-bg)"
                strokeWidth="1.5"
                style={{ transition: 'cx 600ms ease-out, cy 600ms ease-out, fill 300ms' }} />
            )}
          </>
        )}
      </SharpSvg>
      <span style={{
        position: 'absolute', inset: 6, borderRadius: '50%',
        background: 'var(--sb-hover)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        overflow: 'hidden',
      }}>
        {userAvatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={userAvatar} alt=""
               style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        ) : (
          <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--sb-ink)', letterSpacing: '0.02em' }}>
            {initials}
          </span>
        )}
      </span>
    </span>
  )
}

// ── Pill "Upgrade" ────────────────────────────────────────────

function UpgradePill({ state }: { state: BalanceState }) {
  const isCritical = state === 'critico' || state === 'zerado'
  return (
    <Link
      href="/app/billing"
      onClick={(e) => e.stopPropagation()}
      className={`${styles.upgrade} ${isCritical ? styles.upgradeCritical : ''}`}
    >
      <span className={styles.upgradeDot} style={{ background: BALANCE_COLORS[state] }} aria-hidden />
      Upgrade
    </Link>
  )
}

// ── Popover ───────────────────────────────────────────────────

function BalancePopover({ planId, planBalance, planTotal, extraBalance, graceDays, state, daysUntilEmpty, usageDays, onClose }: {
  planId:        PlanId
  planBalance:   number
  planTotal:     number
  extraBalance:  number
  /** Dias restantes da janela pós-cancelamento (0 = sem janela em curso). */
  graceDays:     number
  state:         BalanceState
  daysUntilEmpty: number | null
  usageDays:     { day: string; nodes: number }[]
  onClose:       () => void
}) {
  const planName = getPlanDisplayName(planId)
  const noQuota = planTotal <= 0
  // Cancelou e ainda tem saldo mensal: o prazo importa mais que o plano.
  const inGrace = graceDays > 0 && planBalance > 0
  const stateLabel: Record<BalanceState, string> = {
    saudavel: 'Saudável', atencao: 'Atenção', critico: 'Crítico', zerado: 'Zerado',
  }
  // Conta gratuita não tem cota mensal: estado próprio, em vez de "Zerado".
  // Na janela pós-cancelamento o que importa é o prazo, não a cota — o
  // usuário está tecnicamente no free, mas ainda gastando saldo de assinante.
  const tagColor = inGrace ? BALANCE_COLORS.atencao : noQuota || state === 'saudavel' ? 'var(--sb-ink)' : BALANCE_COLORS[state]
  const tagLabel = inGrace ? 'Cortesia'             : noQuota ? 'Gratuito' : stateLabel[state]

  return (
    <div className={styles.popover} role="dialog" aria-label="Saldo de nodes">
      <div>
        <div className={styles.popHead}>
          <p className={styles.popEyebrow}>Plano {planName}</p>
          <span className={styles.tag} style={{ color: tagColor }}>{tagLabel}</span>
        </div>
        <p className={styles.popNumber} style={{ marginTop: 14 }}>
          {nf.format(planBalance + extraBalance)}<span>nodes</span>
        </p>
        <p className={styles.popDetail}>
          {inGrace
            ? <>{nf.format(planBalance)} mensais expiram em {graceDays} dia{graceDays === 1 ? '' : 's'}{extraBalance > 0 && <> · {nf.format(extraBalance)} extras</>}</>
            : noQuota
              ? <>Sem assinatura ativa{extraBalance > 0 && <> · {nf.format(extraBalance)} extras</>}</>
              : <>{nf.format(planBalance)} mensais acumulados{extraBalance > 0 && <> · {nf.format(extraBalance)} extras</>}</>}
        </p>
      </div>

      {/* Consumo dos últimos 7 dias */}
      <Sparkline days={usageDays} />

      <p className={styles.popText}>
        {inGrace
          ? <>Reassine em até {graceDays} dia{graceDays === 1 ? '' : 's'} para manter o saldo acumulado.</>
          : daysUntilEmpty !== null
            ? <>No ritmo atual, zera em ~{daysUntilEmpty} dia{daysUntilEmpty === 1 ? '' : 's'}.</>
            : 'Sem consumo recente registrado.'}
      </p>
      {!noQuota && (
        <p className={styles.popNote}>
          O que não for usado no mês continua no saldo — nodes acumulam
          enquanto a assinatura estiver ativa.
        </p>
      )}

      <div className={styles.popActions}>
        <Link href="/app/billing" onClick={onClose} className={styles.pill}>
          Ver planos
        </Link>
        <Link href="/app/billing" onClick={onClose} className={styles.linkCta}>
          Comprar avulso
        </Link>
      </div>
    </div>
  )
}

function Sparkline({ days }: { days: { day: string; nodes: number }[] }) {
  if (days.length === 0) return (
    <p className={styles.sparkEmpty}>Sem consumo nos últimos 7 dias.</p>
  )
  const max = Math.max(...days.map(d => d.nodes), 1)
  const todayLabel = new Date().toISOString().slice(0, 10)
  return (
    <div>
      <div className={styles.spark}>
        {days.map((d, i) => {
          const h = (d.nodes / max) * 100
          const isToday = d.day === todayLabel
          return (
            <div key={i} className={styles.sparkCol}>
              <div
                className={`${styles.sparkBar} ${isToday ? styles.sparkToday : ''}`}
                style={{ height: `${Math.max(h, 4)}%` }}
                title={`${d.day}: ${nf.format(d.nodes)} nodes`}
              />
            </div>
          )
        })}
      </div>
      <div className={styles.sparkAxis}>
        <span>7d atrás</span>
        <span>hoje</span>
      </div>
    </div>
  )
}
