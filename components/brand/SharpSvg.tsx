import type { SVGProps } from 'react'

const FACTOR = 2

type SharpSvgProps = Omit<SVGProps<SVGSVGElement>, 'width' | 'height' | 'viewBox'> & {
  /** Tamanho na tela, em px de CSS. */
  width: number
  height: number
  viewBox: string
}

/**
 * SVG com borda lisa em tela 1×.
 *
 * O Chrome desenha contorno de SVG na placa de vídeo com 4 amostras por pixel: a borda
 * tem só 5 tons (o texto comum tem uns 100) e, em tela 1×, diagonal e curva saem em
 * degraus. Aqui o SVG é desenhado com o dobro do tamanho e reduzido pela metade; o
 * will-change mantém a camada na resolução dobrada, e a redução faz a média de 2 × 2
 * pixels: 16 amostras. Medido no Chrome 159: vale de 100% a 150% de escala; em 200% a
 * camada já sai na resolução da tela e o desenho é o normal, com 4× mais pixels.
 *
 * Cada uso é uma camada de composição: serve para marca e ícones fixos na tela, não
 * para listas longas.
 */
export function SharpSvg({ width, height, viewBox, className, style, children, ...svg }: SharpSvgProps) {
  return (
    <span className={className} style={{ display: 'block', flexShrink: 0, width, height }}>
      <svg
        xmlns="http://www.w3.org/2000/svg"
        shapeRendering="geometricPrecision"
        {...svg}
        width={width * FACTOR}
        height={height * FACTOR}
        viewBox={viewBox}
        style={{
          ...style,
          display: 'block',
          transform: `scale(${1 / FACTOR})`,
          transformOrigin: '0 0',
          willChange: 'transform',
        }}
      >
        {children}
      </svg>
    </span>
  )
}
