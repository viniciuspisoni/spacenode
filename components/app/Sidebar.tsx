'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import React from 'react'
import { Brandmark } from '@/components/brand'
import { AvatarComConsumo } from './AvatarComConsumo'
import ThemeSelector from './ThemeSelector'
import GlassIntensityControl from './GlassIntensityControl'
import { hasTeamModule, type PlanId } from '@/lib/plans'
import {
  IconProjects, IconDashboard, IconHistory,
  IconGenerate, IconSpaces, IconRetocar, IconEnhance, IconVideo, IconFinalizar,
  IconHumanizedPlan, IconBlocos3D, IconIsometric, IconBoard, IconMoodboard,
  IconTeam, IconPartners, IconIdentity, IconAccount, IconPlans, IconGuide,
} from './sidebar-icons'
import { TOUR_START_EVENT } from './WelcomeTour'
import { getSidebarModules, isModuleEnabled, type SidebarModule } from '@/lib/nav/modules-config'
import styles from './Sidebar.module.css'

// Ouvido pelo WelcomeTour: a etapa "Do seu jeito" aponta pro seletor de tema,
// que só existe visualmente com a sidebar expandida (rail: expande só no
// hover, e toque não dispara hover — sem isso a etapa mira em um alvo de
// altura zero em qualquer tela sem mouse). O tour força a expansão antes de
// entrar na etapa e devolve ao normal ao sair dela.
export const SIDEBAR_TOUR_EXPAND_EVENT = 'spn:sidebar:tour-expand'

type NavItem = {
  label: string
  href: string
  exact?: boolean
  match?: (pathname: string) => boolean
  Icon: () => React.ReactElement
  onClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void
}

// "Como usar" sempre reabre o onboarding completo. No dashboard o tour começa
// sem navegar; nas demais telas o Link leva a /app#tour e o tour abre ao chegar.
function startTourClick(e: React.MouseEvent<HTMLAnchorElement>) {
  if (window.location.pathname === '/app') {
    e.preventDefault()
    window.dispatchEvent(new Event(TOUR_START_EVENT))
  }
}

const MODULE_ICON: Record<SidebarModule['iconKey'], () => React.ReactElement> = {
  generate:      IconGenerate,
  spaces:        IconSpaces,
  retocar:       IconRetocar,
  enhance:       IconEnhance,
  video:         IconVideo,
  finalizar:     IconFinalizar,
  humanizedPlan: IconHumanizedPlan,
  blocos3d:      IconBlocos3D,
  isometric:     IconIsometric,
  board:         IconBoard,
  moodboard:     IconMoodboard,
}

function toNavItem(m: SidebarModule): NavItem {
  return {
    label: m.label,
    href: m.href,
    exact: m.href === '/app/spaces/new',
    Icon: MODULE_ICON[m.iconKey],
  }
}

const criarItems      = getSidebarModules('criar').map(toNavItem)
const apresentarItems = getSidebarModules('apresentar').map(toNavItem)

// Rótulos em caixa de frase; o eyebrow põe em caixa alta no CSS (leitor de tela
// lê "Projetos", não soletra). A numeração 01/02/03 vem da ordem.
const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Projetos',
    items: [
      // Ordem por feedback de beta (Muda): Dashboard é a porta de entrada,
      // depois os Spaces, depois o Histórico. Nomenclatura "Meus Spaces" pra
      // não confundir com os projetos/pastas do Histórico. O match exclui
      // /app/spaces/new, que volta a ser o dono do item "Spaces" do CRIAR.
      { label: 'Dashboard',     href: '/app',          exact: true,  Icon: IconDashboard },
      // Spaces desativado temporariamente — some do PROJETOS junto com o item
      // do CRIAR (ver lib/nav/modules-config.ts). Reverter junto.
      ...(isModuleEnabled('spaces') ? [{ label: 'Meus Spaces', href: '/app/spaces', exact: false, match: (p: string) => p.startsWith('/app/spaces') && !p.startsWith('/app/spaces/new'), Icon: IconProjects }] : []),
      { label: 'Histórico',     href: '/app/history',  exact: false, Icon: IconHistory   },
    ],
  },
  {
    label: 'Criar',
    items: criarItems,
  },
  ...(apresentarItems.length > 0 ? [{
    label: 'Apresentar',
    items: apresentarItems,
  }] : []),
  {
    label: 'Escritório',
    items: [
      { label: 'Equipe',     href: '/app/equipe',            exact: false, Icon: IconTeam      },
      { label: 'Parcerias',  href: '/app/parcerias',         exact: false, Icon: IconPartners  },
      { label: 'Identidade', href: '/app/settings/identity', exact: false, Icon: IconIdentity },
      { label: 'Conta',      href: '/app/conta',             exact: false, Icon: IconAccount  },
      { label: 'Planos',     href: '/app/billing',           exact: false, Icon: IconPlans    },
      { label: 'Como usar',  href: '/app#tour',              exact: false, match: () => false, Icon: IconGuide, onClick: startTourClick },
    ],
  },
]

/** Atraso para abrir: cruzar a barra a caminho da borda da janela não a abre. */
const OPEN_DELAY = 60
/** Atraso para fechar: passar do limite por um instante não fecha e reabre. */
const CLOSE_DELAY = 120

interface SidebarProps {
  userName: string
  userAvatar: string | null
  planBalance: number
  planTotal: number
  /** Nodes extras (avulsos; 12 meses desde a regra de dezembro/2026). */
  extraBalance: number
  planId: PlanId
}

export default function Sidebar({
  userName, userAvatar,
  planBalance, planTotal, extraBalance, planId,
}: SidebarProps) {
  const pathname = usePathname()
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [tourExpanded, setTourExpanded] = useState(false)
  const hoverTimer = useRef<number | null>(null)

  useEffect(() => {
    const onTourExpand = (e: Event) => setTourExpanded((e as CustomEvent<boolean>).detail)
    window.addEventListener(SIDEBAR_TOUR_EXPAND_EVENT, onTourExpand)
    return () => window.removeEventListener(SIDEBAR_TOUR_EXPAND_EVENT, onTourExpand)
  }, [])

  useEffect(() => () => {
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current)
  }, [])

  const scheduleHover = useCallback((next: boolean) => {
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current)
    hoverTimer.current = window.setTimeout(() => setHovered(next), next ? OPEN_DELAY : CLOSE_DELAY)
  }, [])

  // Sem botões: rail por padrão; abre com o cursor, com o foco de teclado
  // (quem navega por Tab precisa ler os rótulos) ou quando o tour força a etapa do tema.
  const expanded = hovered || focused || tourExpanded

  return (
    <div className={styles.rail}>
      <aside
        className={styles.panel}
        data-expanded={expanded || undefined}
        aria-label="Navegação do app"
        onMouseEnter={() => scheduleHover(true)}
        onMouseLeave={() => scheduleHover(false)}
        onFocus={(e) => {
          if ((e.target as HTMLElement).matches(':focus-visible')) setFocused(true)
        }}
        onBlur={(e) => {
          const next = e.relatedTarget as Node | null
          if (!next || !e.currentTarget.contains(next)) setFocused(false)
        }}
      >
        {/* Assinatura oficial em vetor. O N fica parado no eixo da barra; aberta,
            o nome aparece ao lado. Clicável: leva ao Dashboard (feedback de beta). */}
        <Link href="/app" className={styles.brand} title="Ir para o Dashboard" aria-label="SpaceNode — ir para o Dashboard">
          <Brandmark size={32} wordmarkHidden={!expanded} title="SpaceNode" />
        </Link>

        <nav className={styles.nav} aria-label="Principal">
          {NAV_GROUPS.map((group, gi) => {
            const groupId = `sb-group-${gi}`
            return (
              <div key={group.label} className={styles.group} role="group" aria-labelledby={groupId}>
                <p className={styles.eyebrow}>
                  <span className={styles.eyebrowNum} aria-hidden>{String(gi + 1).padStart(2, '0')}</span>
                  <span id={groupId} className={styles.reveal}>{group.label}</span>
                </p>
                <ul className={styles.list}>
                  {group.items.filter(item => item.href !== '/app/equipe' || hasTeamModule(planId)).map(({ label, href, exact, match, Icon, onClick }) => {
                    const active = match ? match(pathname) : exact ? pathname === href : pathname.startsWith(href)
                    return (
                      <li key={href}>
                        <Link
                          href={href}
                          className={styles.item}
                          aria-current={active ? 'page' : undefined}
                          onClick={onClick}
                        >
                          <span className={styles.icon} aria-hidden><Icon /></span>
                          <span className={`${styles.label} ${styles.reveal}`}>{label}</span>
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )
          })}
        </nav>

        {/* Aparência — só com a barra aberta */}
        <div data-tour="tema" className={styles.appearance}>
          <ThemeSelector variant="compact" />
          <GlassIntensityControl expanded={expanded} className={styles.roundBtn} />
        </div>

        {/* Conta: anel de consumo no eixo, nome e saldo na coluna de texto */}
        <div className={styles.account}>
          <AvatarComConsumo
            userName={userName}
            userAvatar={userAvatar}
            expanded={expanded}
            initialPlanBalance={planBalance}
            initialPlanTotal={planTotal}
            initialExtraBalance={extraBalance}
            initialPlanId={planId}
          />
          <form action="/auth/signout" method="POST" className={`${styles.signout} ${styles.reveal}`}>
            <button type="submit" title="Sair" aria-label="Sair" className={styles.roundBtn}>
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
                <path d="M5 2H2.5A1.5 1.5 0 0 0 1 3.5v7A1.5 1.5 0 0 0 2.5 12H5M9 10l3-3-3-3M12 7H5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </button>
          </form>
        </div>
      </aside>
    </div>
  )
}
