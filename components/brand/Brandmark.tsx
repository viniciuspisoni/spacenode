import {
  LOCKUP_WIDTH,
  N_GRID,
  N_PRINCIPAL,
  WORDMARK_BASELINE,
  WORDMARK_LETTERS,
  WORDMARK_PATH,
} from './geometry';
import { SharpSvg } from './SharpSvg';
import { StructuralN } from './StructuralN';

const TONES = {
  primary: '#151618', // Grafite — fundos claros
  reverse: '#FFFFFF', // Branco — fundos escuros
} as const;

type BrandmarkProps = {
  /** Altura da assinatura em px (grade 64). */
  size?: number;
  /** `horizontal` é a assinatura oficial; `symbol` isola o N estrutural. */
  variant?: 'horizontal' | 'symbol';
  /** `auto` herda a cor do texto (currentColor). */
  tone?: 'auto' | 'primary' | 'reverse';
  /** Esconde o nome mantendo a geometria da assinatura (ex.: sidebar recolhida). */
  wordmarkHidden?: boolean;
  /**
   * Encaixa o N na grade de pixel em qualquer `size` (sem isso, só o 32 encaixa):
   * a escala vira haste/14 com haste inteira, e `size` passa a ser a caixa do SVG,
   * com o N centrado nela. Também encaixa a linha de base e as hastes do nome, e
   * suaviza a borda (ver SharpSvg): é o modo para tela 1×.
   */
  snap?: boolean;
  className?: string;
  title?: string;
};

/** Haste do N na grade 64: os apoios têm 14 unidades de largura (4→18 e 46→60). */
const N_STEM = 14;
/** Começo e fim do N na grade: 4 → 60 nos dois eixos. */
const N_START = 4;
const N_SPAN = 56;

/**
 * Escala e recorte do viewBox para o N cair em pixel inteiro numa caixa de `size` px.
 * Os contornos retos do N ficam em x = 4, 18, 46, 60 e y = 4, 60: todos distam
 * múltiplos de 14 unidades. Com escala haste/14 (haste inteira em px), basta pôr o
 * começo do N (4, 4) num pixel inteiro para todas as bordas retas caírem na grade,
 * em 1× e em 2×. A haste é a mais próxima da escala nominal size/64.
 */
function snapGeometry(size: number) {
  const stem = Math.max(1, Math.round((N_STEM * size) / N_GRID));
  const scale = stem / N_STEM;
  const inset = Math.floor((size - (N_SPAN * stem) / N_STEM) / 2);
  const origin = N_START - inset / scale;
  const width = Math.ceil((LOCKUP_WIDTH - origin) * scale);
  return {
    width,
    scale,
    origin,
    viewBox: [origin, origin, width / scale, size / scale]
      .map((v) => Number(v.toFixed(4)))
      .join(' '),
  };
}

/** Quanto uma haste pode andar além do deslocamento do nome inteiro, em px. */
const MAX_NUDGE = 0.34;

/**
 * Encaixe do nome na grade de pixel, como o hinting de uma fonte: os contornos não
 * mudam, só a posição de cada letra, em frações de pixel. A linha de base vai para o
 * pixel inteiro mais próximo; as letras com haste reta (p, a, n, d) levam a haste ao
 * pixel inteiro e as redondas seguem a média delas, para o espaçamento não abrir.
 */
function snapWordmark(scale: number, origin: number) {
  const toGrid = (v: number) => {
    const px = (v - origin) * scale;
    return Math.round(px) - px;
  };
  const stems = WORDMARK_LETTERS.flatMap(({ stem }) => (stem === undefined ? [] : [toGrid(stem)]));
  const mean = stems.reduce((sum, v) => sum + v, 0) / stems.length;
  const dy = toGrid(WORDMARK_BASELINE);
  return WORDMARK_LETTERS.map(({ d, stem }) => {
    const own = stem === undefined ? mean : toGrid(stem);
    const dx = Math.abs(own - mean) <= MAX_NUDGE ? own : mean;
    return { d, transform: `translate(${(dx / scale).toFixed(3)} ${(dy / scale).toFixed(3)})` };
  });
}

/**
 * Assinatura oficial: N estrutural + wordmark em curvas, com as proporções do manual.
 * A mesma matriz vetorial compõe a assinatura compacta e a principal.
 */
export function Brandmark({
  size = 32,
  variant = 'horizontal',
  tone = 'auto',
  wordmarkHidden = false,
  snap = false,
  className,
  title = 'SpaceNode',
}: BrandmarkProps) {
  const color = tone === 'auto' ? 'currentColor' : TONES[tone];

  if (variant === 'symbol') {
    return <StructuralN size={size} color={color} className={className} title={title} />;
  }

  // Largura inteira: com fração (ex.: 241,31 px) o navegador desliza o desenho entre
  // pixels e as hastes finas do nome ficam moles em tela 1×. A largura arredonda para
  // cima e o viewBox cresce junto (só ganha respiro à direita), para a escala seguir
  // exatamente size/64 nos dois eixos. Com o viewBox fixo em 351 o "meet" encolhia o
  // desenho e o centralizava na vertical, tirando as hastes do N da grade de pixel.
  // Em size 32 (escala 0,5) toda coordenada do N cai em pixel inteiro, em 1× e em 2×;
  // nos outros tamanhos, `snap` escolhe a escala que encaixa (ver snapGeometry).
  const nameStyle = { opacity: wordmarkHidden ? 0 : 1, transition: 'opacity 180ms ease' };

  if (snap) {
    const { width, viewBox, scale, origin } = snapGeometry(size);
    return (
      <SharpSvg
        width={width}
        height={size}
        viewBox={viewBox}
        fill={color}
        className={className}
        role="img"
        aria-label={title}
      >
        <path d={N_PRINCIPAL.apoioEsquerdo} />
        <path d={N_PRINCIPAL.ligacao} />
        <path d={N_PRINCIPAL.apoioDireito} />
        <g style={nameStyle}>
          {snapWordmark(scale, origin).map((letter, i) => (
            <path key={i} d={letter.d} transform={letter.transform} />
          ))}
        </g>
      </SharpSvg>
    );
  }

  const width = Math.ceil((size * LOCKUP_WIDTH) / N_GRID);
  const viewBox = `0 0 ${Number(((width * N_GRID) / size).toFixed(4))} ${N_GRID}`;
  return (
    <svg
      width={width}
      height={size}
      viewBox={viewBox}
      fill={color}
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label={title}
      shapeRendering="geometricPrecision"
      style={{ display: 'block', flexShrink: 0, overflow: 'visible' }}
    >
      <path d={N_PRINCIPAL.apoioEsquerdo} />
      <path d={N_PRINCIPAL.ligacao} />
      <path d={N_PRINCIPAL.apoioDireito} />
      <path d={WORDMARK_PATH} style={nameStyle} />
    </svg>
  );
}
