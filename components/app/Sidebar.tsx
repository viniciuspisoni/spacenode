'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import React from 'react'
import { StructuralN, Logo } from '@/components/brand'
import { AvatarComConsumo } from './AvatarComConsumo'
import ThemeSelector from './ThemeSelector'
import GlassIntensityControl from './GlassIntensityControl'
import type { PlanId } from '@/lib/plans'
import {
  IconProjects, IconDashboard, IconHistory,
  IconGenerate, IconSpaces, IconRetocar, IconEnhance, IconVideo, IconFinalizar,
  IconHumanizedPlan, IconBlocos3D, IconIsometric, IconBoard, IconMoodboard,
  IconTeam, IconIdentity, IconAccount, IconPlans, IconGuide,
} from './sidebar-icons'
import { TOUR_START_EVENT } from './WelcomeTour'
import InstallAppItem from '@/components/pwa/InstallAppItem'
import { getSidebarModules, isModuleEnabled, type SidebarModule } from '@/lib/nav/modules-config'

// Ouvido pelo WelcomeTour: a etapa "Do seu jeito" aponta pro seletor de tema,
// que só existe visualmente com a sidebar expandida (rail: expande só no
// hover, e toque não dispara hover — sem isso a etapa mira em um alvo de
// altura zero em qualquer tela sem mouse). O tour força a expansão antes de
// entrar na etapa e devolve ao normal ao sair dela.
export const SIDEBAR_TOUR_EXPAND_EVENT = 'spn:sidebar:tour-expand'

type NavItem = {
  label: string
  href: string | null
  exact?: boolean
  match?: (pathname: string) => boolean
  Icon: () => React.ReactElement
  badge?: string
  badgeTone?: 'green' | 'muted'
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

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'PROJETOS',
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
    label: 'CRIAR',
    items: criarItems,
  },
  ...(apresentarItems.length > 0 ? [{
    label: 'APRESENTAR',
    items: apresentarItems,
  }] : []),
  {
    label: 'ESCRITÓRIO',
    items: [
      { label: 'Equipe',     href: '/app/equipe',            exact: false, Icon: IconTeam      },
      { label: 'Parcerias',  href: '/app/parcerias',         exact: false, Icon: IconTeam      },
      { label: 'Identidade', href: '/app/settings/identity', exact: false, Icon: IconIdentity },
      { label: 'Conta',      href: '/app/conta',             exact: false, Icon: IconAccount  },
      { label: 'Planos',     href: '/app/billing',           exact: false, Icon: IconPlans    },
      { label: 'Como usar',  href: '/app#tour',              exact: false, match: () => false, Icon: IconGuide, onClick: startTourClick },
    ],
  },
]

const SIDEBAR_COLLAPSED = 76
const SIDEBAR_EXPANDED = 276

interface SidebarProps {
  userName: string
  userAvatar: string | null
  planBalance: number
  planTotal: number
  /** Nodes extras (avulsos, sem validade). */
  extraBalance: number
  planId: PlanId
}

export default function Sidebar({
  userName, userAvatar,
  planBalance, planTotal, extraBalance, planId,
}: SidebarProps) {
  const pathname = usePathname()
  const [hovered, setHovered] = useState(false)
  const [hoveredItem, setHoveredItem] = useState<string | null>(null)
  const [tourExpanded, setTourExpanded] = useState(false)

  useEffect(() => {
    const onTourExpand = (e: Event) => setTourExpanded((e as CustomEvent<boolean>).detail)
    window.addEventListener(SIDEBAR_TOUR_EXPAND_EVENT, onTourExpand)
    return () => window.removeEventListener(SIDEBAR_TOUR_EXPAND_EVENT, onTourExpand)
  }, [])

  // Sem botões: rail por padrão; abre quando o cursor se aproxima da sidebar,
  // ou quando o tour de boas-vindas força a etapa do tema.
  const expanded = hovered || tourExpanded

  return (
    <aside
      className="spn-glass spn-glass--chrome"
      style={{
        width: expanded ? SIDEBAR_EXPANDED : SIDEBAR_COLLAPSED,
        transition: 'width 0.5s cubic-bezier(0.4,0,0.2,1), box-shadow 0.45s ease',
        // Sem cor de fundo própria: quem pinta é .spn-glass. O degradê opaco
        // antigo cortava o papel de parede na vertical inteira — a sidebar
        // deixava de fazer parte da mesma superfície do resto do app.
        display: 'flex',
        flexDirection: 'column',
        flexShrink: 0,
        overflow: 'hidden',
        borderRadius: 'var(--r-card)',
        height: 'calc(100vh - 12px)',
        margin: 6,
        position: 'sticky',
        top: 6,
        boxShadow: 'var(--shadow-float), inset 0 0.5px 0 var(--glass-spec)',
        zIndex: 20,
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* Logo — wordmark horizontal limpo (igual à LP) quando expandido,
          símbolo "N" isolado quando colapsado. Clicável: leva ao Dashboard
          (feedback de beta — clicar no logo/"spacenode" deve ir pro início). */}
      <Link href="/app" title="Ir para o Dashboard" aria-label="Ir para o Dashboard" style={{
        position: 'relative',
        height: 78,
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: expanded ? 'flex-start' : 'center',
        paddingLeft: expanded ? 20 : 0,
        color: 'var(--color-sidebar-foreground)',
        transition: 'padding 0.5s cubic-bezier(0.4,0,0.2,1)',
        textDecoration: 'none',
        cursor: 'pointer',
      }}>
        {/* Símbolo isolado — visível só colapsado */}
        <div
          aria-hidden
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            opacity: expanded ? 0 : 1,
            // Abrir: some rápido. Fechar: entra depois que o lockup já saiu.
            transition: expanded ? 'opacity 0.18s ease' : 'opacity 0.26s ease 0.18s',
            pointerEvents: 'none',
          }}
        >
          <StructuralN size={44} aria-hidden />
        </div>

        {/* Lockup horizontal compartilhado com a landing page — visível só expandido */}
        <div style={{
          opacity: expanded ? 1 : 0,
          // Abrir: entra depois que o N já saiu. Fechar: some rápido.
          transition: expanded ? 'opacity 0.34s ease 0.16s' : 'opacity 0.16s ease',
          whiteSpace: 'nowrap',
        }}>
          <Logo symbolSize={36} color="currentColor" />
        </div>
      </Link>

      {/* Hairline sob o logo — estrutura (estilo header premium) */}
      <div
        aria-hidden
        style={{
          height: 0.5,
          background: 'var(--color-border-strong)',
          margin: expanded ? '0 16px' : '0 14px',
          flexShrink: 0,
          transition: 'margin 0.5s cubic-bezier(0.4,0,0.2,1)',
        }}
      />

      {/* Nav */}
      <nav
        className="spn-sidebar-nav"
        style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: 0,
          padding: expanded ? '4px 12px 10px' : '4px 9px 10px',
        }}
      >
        {NAV_GROUPS.map((group, gi) => (
          <div key={group.label} style={{ marginTop: expanded ? (gi === 0 ? 0 : 14) : (gi === 0 ? 0 : 12) }}>
            {gi > 0 && (
              <div aria-hidden style={{
                height: 0.5,
                background: 'var(--color-border-strong)',
                margin: expanded ? '0 10px 13px' : '0 14px 12px',
                flexShrink: 0,
              }} />
            )}
            <div style={{
              fontSize: 10, fontWeight: 500, letterSpacing: '0.16em',
              textTransform: 'uppercase' as const,
              color: 'var(--color-text-tertiary)',
              padding: expanded ? '0 10px' : 0,
              height: expanded ? 22 : 8,
              display: 'flex', alignItems: 'center',
              whiteSpace: 'nowrap' as const,
              opacity: expanded ? 1 : 0,
              transition: 'opacity 0.3s ease 0.1s, height 0.34s ease',
              marginBottom: expanded ? 2 : 0,
            }}>
              {group.label}
            </div>

            {group.items.map(({ label, href, exact, match, Icon, badge, badgeTone, onClick }) => {
              const active = href
                ? (match ? match(pathname) : exact ? pathname === href : pathname.startsWith(href))
                : false
              const disabled = href === null
              const itemKey = href || label
              const isItemHovered = hoveredItem === itemKey

              const badgeColor = badgeTone === 'muted'
                ? { color: 'var(--color-text-tertiary)', bg: 'var(--color-chip)' }
                : { color: 'var(--color-accent)', bg: 'var(--color-accent-bg)' }

              const inner = (
                <>
                  {active && (
                    <span aria-hidden style={{
                      position: 'absolute', left: 0, top: '50%', transform: 'translateY(-50%)',
                      width: 3, height: expanded ? 20 : 22, borderRadius: 999,
                      background: 'var(--color-accent)',
                      boxShadow: '0 0 12px var(--color-accent-glow)',
                    }} />
                  )}
                  <div style={{
                    width: 30,
                    height: 30,
                    flexShrink: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: disabled ? 'var(--color-text-quaternary)' : active || isItemHovered ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
                    transition: 'color 0.2s',
                  }}>
                    <span style={{ display: 'flex', transform: 'scale(0.92)' }}>
                      <Icon />
                    </span>
                  </div>
                  <span style={{
                    fontSize: 13,
                    color: disabled ? 'var(--color-text-quaternary)' : active || isItemHovered ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
                    whiteSpace: 'nowrap' as const,
                    fontWeight: active ? 540 : 450,
                    letterSpacing: '-0.012em',
                    opacity: expanded ? 1 : 0,
                    transition: 'opacity 0.3s ease 0.08s, color 0.2s',
                    flex: expanded ? 1 : '0 0 0px',
                    overflow: 'hidden',
                  }}>
                    {label}
                  </span>
                  {badge && expanded && (
                    <span style={{
                      fontSize: 8, fontWeight: 600, letterSpacing: '0.08em',
                      textTransform: 'uppercase' as const,
                      color: badgeColor.color,
                      background: badgeColor.bg,
                      padding: '2px 6px', borderRadius: 7,
                      whiteSpace: 'nowrap' as const, flexShrink: 0,
                    }}>
                      {badge}
                    </span>
                  )}
                </>
              )

              const sharedStyle: React.CSSProperties = {
                position: 'relative',
                display: 'flex', alignItems: 'center', justifyContent: expanded ? 'flex-start' : 'center', gap: expanded ? 10 : 0,
                padding: expanded ? '0 10px' : 0, height: 38, borderRadius: 12,
                textDecoration: 'none', flexShrink: 0,
                // Mesmo material dos demais controles de vidro (tokens de
                // estado em globals.css :205): hover acende a aresta, ativo
                // fica em relevo com anel — não mais dois cinzas chapados.
                background: active
                  ? 'var(--glass-raised)'
                  : isItemHovered
                    ? 'var(--glass-hover)'
                    : 'transparent',
                boxShadow: active
                  ? 'inset 0 0.5px 0 var(--glass-spec-hover), inset 0 0 0 0.5px var(--glass-line-hover)'
                  : isItemHovered
                    ? 'inset 0 0.5px 0 var(--glass-spec-hover)'
                    : 'none',
                transition: 'background var(--dur-hover) var(--ease), box-shadow var(--dur-hover) var(--ease)',
                cursor: disabled ? 'default' : 'pointer',
                opacity: disabled ? 0.5 : 1,
              }

              const hoverHandlers = disabled ? {} : {
                onMouseEnter: () => setHoveredItem(itemKey),
                onMouseLeave: () => setHoveredItem(null),
              }

              return href ? (
                <Link key={href} href={href} style={sharedStyle} onClick={onClick} {...hoverHandlers}>
                  {inner}
                </Link>
              ) : (
                <div key={label} style={sharedStyle} {...hoverHandlers}>
                  {inner}
                </div>
              )
            })}
          </div>
        ))}

        {/* Fecha o ESCRITÓRIO. Só aparece quando o navegador realmente
            oferece instalação e o app ainda não está instalado — fora disso
            não ocupa espaço nem promete o que não dá. */}
        <InstallAppItem expanded={expanded} />
      </nav>

      {/* Aparência — visível quando expandida */}
      <div data-tour="tema" style={{
        padding: expanded ? '8px 12px' : '8px 0 0',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        opacity: expanded ? 1 : 0,
        height: expanded ? 'auto' : 0,
        overflow: 'hidden',
        transition: 'opacity 0.3s ease 0.08s',
        flexShrink: 0,
      }}>
        <ThemeSelector variant="compact" />
        <GlassIntensityControl expanded={expanded} />
      </div>

      {/* User com anel de consumo */}
      <div style={{
        padding: expanded ? '10px 10px 12px' : '10px 0 12px',
        borderTop: '0.5px solid var(--color-border)',
        flexShrink: 0,
        position: 'relative',
        display: 'flex',
        justifyContent: 'center',
      }}>
        <AvatarComConsumo
          userName={userName}
          userAvatar={userAvatar}
          expanded={expanded}
          initialPlanBalance={planBalance}
          initialPlanTotal={planTotal}
          initialExtraBalance={extraBalance}
          initialPlanId={planId}
        />
        <div style={{
          position: 'absolute', right: 14, top: '50%', transform: 'translateY(-50%)',
          opacity: expanded ? 1 : 0, transition: 'opacity 0.3s ease',
          pointerEvents: expanded ? 'auto' : 'none',
        }}>
          <form action="/auth/signout" method="POST">
            <button type="submit" title="Sair" style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4, color: 'var(--color-text-tertiary)', display: 'flex' }}>
              <svg width="13" height="13" viewBox="0 0 14 14" fill="none">
                <path d="M5 2H2.5A1.5 1.5 0 0 0 1 3.5v7A1.5 1.5 0 0 0 2.5 12H5M9 10l3-3-3-3M12 7H5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </button>
          </form>
        </div>
      </div>
    </aside>
  )
}
