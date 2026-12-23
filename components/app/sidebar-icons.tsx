// Set de ícones da sidebar — desenhados na grade em que aparecem: 18 × 18, uma
// unidade = um pixel em tela 1×. Regras:
// - linha reta em coordenada .5 (2.5, 15.5…): o traço enche um pixel inteiro, sem
//   sobrar meio-tom dos lados. Desenhar em 24 e reduzir para 18 punha as linhas entre
//   dois pixels, e o mesmo quadrado saía com um lado fino e o outro grosso;
// - círculo com os quatro extremos em .5; inclinação de preferência 45° ou 2:1;
// - onde há linha no centro, o desenho é ímpar e fica meio pixel fora do eixo (não se
//   nota); a linha borrada, sim;
// - traço único, terminações e junções arredondadas, sem preenchimento.

import { SharpSvg } from '@/components/brand/SharpSvg'

type IconProps = { size?: number }

const SVG = ({ size = 18, children }: IconProps & { children: React.ReactNode }) => (
  <SharpSvg
    width={size}
    height={size}
    viewBox="0 0 18 18"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.15"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {children}
  </SharpSvg>
)

// ── PROJETOS ──────────────────────────────────────────────
export const IconProjects = (p: IconProps = {}) => (
  <SVG {...p}>
    <path d="M2.5 13V5A1.5 1.5 0 0 1 4 3.5h2.4a1.5 1.5 0 0 1 1.06.44L9 5.5h5A1.5 1.5 0 0 1 15.5 7v6a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 13z" />
  </SVG>
)

export const IconDashboard = (p: IconProps = {}) => (
  <SVG {...p}>
    <rect x="2.5" y="2.5" width="5" height="5" rx="1.25" />
    <rect x="10.5" y="2.5" width="5" height="5" rx="1.25" />
    <rect x="2.5" y="10.5" width="5" height="5" rx="1.25" />
    <rect x="10.5" y="10.5" width="5" height="5" rx="1.25" />
  </SVG>
)

export const IconHistory = (p: IconProps = {}) => (
  <SVG {...p}>
    <path d="M2.5 9.5A6.5 6.5 0 1 0 4.75 4.1" />
    <path d="M2.5 2.5v4h4" />
    <path d="M8.5 5.5v4l2.5 1.5" />
  </SVG>
)

// ── CRIAR ─────────────────────────────────────────────────
export const IconGenerate = (p: IconProps = {}) => (
  <SVG {...p}>
    <rect x="2.5" y="2.5" width="13" height="13" rx="2" />
    <circle cx="6.5" cy="6.5" r="1" />
    <path d="M15.5 11.25l-2.19-2.19a1.5 1.5 0 0 0-2.12 0L4.75 15.5" />
  </SVG>
)

export const IconSpaces = (p: IconProps = {}) => (
  <SVG {...p}>
    <rect x="6.5" y="2.5" width="9" height="9" rx="1.75" />
    <path d="M11.5 15.5h-7a2 2 0 0 1-2-2v-7" />
  </SVG>
)

export const IconRetocar = (p: IconProps = {}) => (
  <SVG {...p}>
    <path d="M9.5 15.5h6" />
    <path d="M11.75 3.25a1.77 1.77 0 0 1 2.5 2.5L5.5 14.5l-3.15.65.65-3.15z" />
  </SVG>
)

export const IconEnhance = (p: IconProps = {}) => (
  <SVG {...p}>
    <path d="M5.5 2.5h-2a1 1 0 0 0-1 1v2" />
    <path d="M11.5 2.5h2a1 1 0 0 1 1 1v2" />
    <path d="M14.5 11.5v2a1 1 0 0 1-1 1h-2" />
    <path d="M2.5 11.5v2a1 1 0 0 0 1 1h2" />
    <path d="M6.5 8.5h4M8.5 6.5v4" />
  </SVG>
)

export const IconVideo = (p: IconProps = {}) => (
  <SVG {...p}>
    <rect x="1.5" y="4.5" width="10" height="9" rx="1.75" />
    <path d="M11.5 7.5l5-2.5v8l-5-2.5" />
  </SVG>
)

export const IconFinalizar = (p: IconProps = {}) => (
  <SVG {...p}>
    <rect x="2.5" y="2.5" width="13" height="13" rx="2" />
    <path d="M5.75 9.25L8 11.5l4.25-4.25" />
  </SVG>
)

// ── APRESENTAR ────────────────────────────────────────────
export const IconHumanizedPlan = (p: IconProps = {}) => (
  <SVG {...p}>
    <rect x="2.5" y="2.5" width="13" height="13" rx="1.75" />
    <path d="M2.5 7.5h5M7.5 2.5v5M7.5 10.5v5M10.5 10.5h5" />
  </SVG>
)

export const IconBlocos3D = (p: IconProps = {}) => (
  <SVG {...p}>
    <path d="M7.5 5.5l5 2.5v5.5l-5 2.5-5-2.5V8l5-2.5z" />
    <path d="M2.5 8l5 2.5 5-2.5M7.5 10.5V16" />
    <path d="M14.5 2.5v4M12.5 4.5h4" />
  </SVG>
)

export const IconIsometric = (p: IconProps = {}) => (
  <SVG {...p}>
    <path d="M8.5 2.5l6 3V12l-6 3-6-3V5.5l6-3z" />
    <path d="M2.5 5.5l6 3 6-3M8.5 8.5V15" />
  </SVG>
)

export const IconBoard = (p: IconProps = {}) => (
  <SVG {...p}>
    <rect x="2.5" y="2.5" width="13" height="13" rx="1.75" />
    <rect x="4.5" y="4.5" width="5" height="4" rx="0.75" />
    <path d="M11.5 5.5h2M11.5 8.5h2M4.5 10.5h9M4.5 12.5h6" />
  </SVG>
)

export const IconMoodboard = (p: IconProps = {}) => (
  <SVG {...p}>
    <rect x="2.5" y="2.5" width="13" height="13" rx="1.75" />
    <rect x="4.5" y="4.5" width="3" height="3" rx="0.75" />
    <rect x="10.5" y="4.5" width="3" height="3" rx="0.75" />
    <rect x="4.5" y="10.5" width="3" height="3" rx="0.75" />
    <rect x="10.5" y="10.5" width="3" height="3" rx="0.75" />
  </SVG>
)

// ── ESCRITÓRIO ────────────────────────────────────────────
export const IconTeam = (p: IconProps = {}) => (
  <SVG {...p}>
    <circle cx="7" cy="6" r="2.5" />
    <path d="M2.5 14.5c0-2.4 2-4 4.5-4s4.5 1.6 4.5 4" />
    <path d="M12 3.5a2.5 2.5 0 0 1 0 5M13.5 10.9c1.25.7 2 1.95 2 3.6" />
  </SVG>
)

export const IconIdentity = (p: IconProps = {}) => (
  <SVG {...p}>
    <rect x="1.5" y="3.5" width="15" height="11" rx="1.75" />
    <circle cx="6" cy="7" r="1.5" />
    <path d="M3.5 12c.3-1 1.3-1.5 2.5-1.5s2.2.5 2.5 1.5" />
    <path d="M10.5 7.5h3.5M10.5 10.5h3.5" />
  </SVG>
)

export const IconAccount = (p: IconProps = {}) => (
  <SVG {...p}>
    <circle cx="8.5" cy="5.5" r="3" />
    <path d="M2.5 15.5c0-3 2.6-5 6-5s6 2 6 5" />
  </SVG>
)

export const IconPlans = (p: IconProps = {}) => (
  <SVG {...p}>
    <path d="M9 2.5l6.5 3.25L9 9 2.5 5.75 9 2.5z" />
    <path d="M2.5 9L9 12.25 15.5 9" />
    <path d="M2.5 12.25L9 15.5l6.5-3.25" />
  </SVG>
)

// ── AJUDA ─────────────────────────────────────────────────
/** Ficha do grupo beta: balão de conversa com duas linhas de texto. */
export const IconFeedback = (p: IconProps = {}) => (
  <SVG {...p}>
    <path d="M4 3.5h10A1.5 1.5 0 0 1 15.5 5v6a1.5 1.5 0 0 1-1.5 1.5H8.5l-3 3v-3H4A1.5 1.5 0 0 1 2.5 11V5A1.5 1.5 0 0 1 4 3.5z" />
    <path d="M5.5 6.5h7M5.5 9.5h4" />
  </SVG>
)

export const IconGuide = (p: IconProps = {}) => (
  <SVG {...p}>
    <circle cx="9" cy="9" r="6.5" />
    <path d="M11.6 6.4l-1.5 3.7-3.7 1.5 1.5-3.7 3.7-1.5z" />
  </SVG>
)
