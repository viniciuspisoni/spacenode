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
  IconTeam, IconIdentity, IconAccount, IconPlans, IconGuide, IconFeedback,
} from './sidebar-icons'
import { getSidebarModules, isModuleEnabled, type SidebarModule } from '@/lib/nav/modules-config'
import { SIDEBAR_TOUR_EXPAND_EVENT, TOUR_START_EVENT, navTarget } from '@/lib/onboarding/tour'
import styles from './Sidebar.module.css'

// O "Como usar" (WelcomeTour) aponta para itens desta barra, que recolhida
// só mostra os ícones e abre no hover (toque não tem hover). Nos passos que
// miram aqui, o tour manda abrir a barra por este evento e devolve ao sair.
export { SIDEBAR_TOUR_EXPAND_EVENT }

type NavItem = {
  label: string
  href: string
  /** data-tour: alvo das caixinhas do "Como usar" (lib/onboarding/tour.ts). */
  tour: string
  exact?: boolean
  match?: (pathname: string) => boolean
  Icon: () => React.ReactElement
  onClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void
}

// "Como usar" abre o passo a passo na própria tela, sem navegar: os alvos das
// caixinhas (esta barra, o saldo e o Nodi) estão em todas as telas do app. O
// href /app#tour fica para abrir em outra aba (o tour abre ao chegar).
function startTourClick(e: React.MouseEvent<HTMLAnchorElement>) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
  e.preventDefault()
  window.dispatchEvent(new Event(TOUR_START_EVENT))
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
    tour: navTarget(m.id),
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
      { label: 'Dashboard',     href: '/app',          tour: navTarget('dashboard'), exact: true,  Icon: IconDashboard },
      // Spaces desativado temporariamente — some do PROJETOS junto com o item
      // do CRIAR (ver lib/nav/modules-config.ts). Reverter junto.
      ...(isModuleEnabled('spaces') ? [{ label: 'Meus Spaces', href: '/app/spaces', tour: navTarget('meus_spaces'), exact: false, match: (p: string) => p.startsWith('/app/spaces') && !p.startsWith('/app/spaces/new'), Icon: IconProjects }] : []),
      { label: 'Histórico',     href: '/app/history',  tour: navTarget('historico'), exact: false, Icon: IconHistory   },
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
      { label: 'Equipe',     href: '/app/equipe',            tour: navTarget('equipe'),     exact: false, Icon: IconTeam      },
      { label: 'Parcerias',  href: '/app/parcerias',         tour: navTarget('parcerias'),  exact: false, Icon: IconTeam      },
      { label: 'Identidade', href: '/app/settings/identity', tour: navTarget('identidade'), exact: false, Icon: IconIdentity },
      { label: 'Conta',      href: '/app/conta',             tour: navTarget('conta'),      exact: false, Icon: IconAccount  },
      { label: 'Planos',     href: '/app/billing',           tour: navTarget('planos'),     exact: false, Icon: IconPlans    },
      { label: 'Como usar',  href: '/app#tour',              tour: navTarget('como_usar'),  exact: false, match: () => false, Icon: IconGuide, onClick: startTourClick },
    ],
  },
]

// Ficha do grupo beta: só aparece para quem o dono ativou em /admin/beta (o
// layout decide e passa betaFeedback). Fecha o grupo Escritório, depois do "Como usar".
const FEEDBACK_ITEM: NavItem = {
  label: 'Fichas beta', href: '/app/feedback', tour: navTarget('feedback_beta'), exact: false, Icon: IconFeedback,
}
const NAV_GROUPS_BETA = NAV_GROUPS.map((group, i) =>
  i === NAV_GROUPS.length - 1 ? { ...group, items: [...group.items, FEEDBACK_ITEM] } : group,
)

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
  /** Mostra a ficha do grupo beta (/app/feedback). */
  betaFeedback?: boolean
}

export default function Sidebar({
  userName, userAvatar,
  planBalance, planTotal, extraBalance, planId, betaFeedback = false,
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
  // (quem navega por Tab precisa ler os rótulos) ou quando o "Como usar" aponta para ela.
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
          <Brandmark size={40} snap wordmarkHidden={!expanded} title="SpaceNode" />
        </Link>

        <nav className={styles.nav} aria-label="Principal">
          {(betaFeedback ? NAV_GROUPS_BETA : NAV_GROUPS).map((group, gi) => {
            const groupId = `sb-group-${gi}`
            return (
              <div key={group.label} className={styles.group} role="group" aria-labelledby={groupId}>
                <p className={styles.eyebrow}>
                  <span className={styles.eyebrowNum} aria-hidden>{String(gi + 1).padStart(2, '0')}</span>
                  <span id={groupId} className={styles.reveal}>{group.label}</span>
                </p>
                <ul className={styles.list}>
                  {group.items.filter(item => item.href !== '/app/equipe' || hasTeamModule(planId)).map(({ label, href, tour, exact, match, Icon, onClick }) => {
                    const active = match ? match(pathname) : exact ? pathname === href : pathname.startsWith(href)
                    return (
                      <li key={href}>
                        <Link
                          href={href}
                          className={styles.item}
                          aria-current={active ? 'page' : undefined}
                          data-tour={tour}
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
        <div className={styles.account} data-tour="saldo">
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
              {/* 14 × 14 com as retas em .5: um pixel inteiro por traço em tela 1× */}
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
                <path d="M5.5 2.5h-3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h3M9.5 4.5l3 3-3 3M12.5 7.5h-7" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </button>
          </form>
        </div>
      </aside>
    </div>
  )
}
