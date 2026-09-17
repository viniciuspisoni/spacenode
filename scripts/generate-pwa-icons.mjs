// Gera os ícones PNG da PWA a partir do N Constellation — a identidade ATUAL
// (a evolução de marca de 09/2026 não foi adotada). A geometria é a mesma de
// components/brand/ConstellationN.tsx e de app/apple-icon.tsx: viewBox 64,
// quatro nós r3, três traços de 1.5, monocromático sobre #1A1A1A.
//
// Reexecutar depois de qualquer mudança na marca:
//   node scripts/generate-pwa-icons.mjs
//
// Os PNGs são versionados (public/icons/) de propósito: o manifest precisa de
// arquivos estáticos e cacheáveis, e gerar em build custaria tempo à toa.
import sharp from 'sharp'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'public', 'icons')

const INK = '#FAFAFA'
const BG = '#1A1A1A'

/**
 * @param {object} o
 * @param {'any'|'maskable'} o.purpose  maskable = sangria total (o SO aplica a
 *   máscara); any = quadrado com cantos arredondados, como o apple-icon.
 * @param {number} o.scale  fator aplicado à marca em torno do centro (32,32).
 *   O traço é dividido pelo mesmo fator para manter o peso óptico.
 */
function markup({ purpose, scale }) {
  const stroke = (1.5 / scale).toFixed(3)
  const node = (3 / scale).toFixed(3)
  const transform = `translate(32 32) scale(${scale}) translate(-32 -32)`
  // 22% é o raio do apple-icon atual; na sangria não há canto a arredondar.
  const backdrop =
    purpose === 'maskable'
      ? `<rect width="64" height="64" fill="${BG}"/>`
      : `<rect width="64" height="64" rx="14.08" ry="14.08" fill="${BG}"/>`

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" shape-rendering="geometricPrecision">
  ${backdrop}
  <g transform="${transform}">
    <g stroke="${INK}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" fill="none">
      <line x1="16" y1="16" x2="16" y2="48"/>
      <line x1="16" y1="16" x2="48" y2="48"/>
      <line x1="48" y1="16" x2="48" y2="48"/>
    </g>
    <g fill="${INK}">
      <circle cx="16" cy="16" r="${node}"/>
      <circle cx="16" cy="48" r="${node}"/>
      <circle cx="48" cy="48" r="${node}"/>
      <circle cx="48" cy="16" r="${node}"/>
    </g>
  </g>
</svg>`
}

// A marca ocupa 50% do quadro (16→48 de 64). Na sangria ela é reduzida para
// 0,85 — os cantos passam a cair a 60% do meio-quadro, bem dentro do círculo
// de segurança de 80% que as máscaras de Android/Windows usam.
const TARGETS = [
  { file: 'icon-192.png', size: 192, purpose: 'any', scale: 1 },
  { file: 'icon-512.png', size: 512, purpose: 'any', scale: 1 },
  { file: 'icon-maskable-192.png', size: 192, purpose: 'maskable', scale: 0.85 },
  { file: 'icon-maskable-512.png', size: 512, purpose: 'maskable', scale: 0.85 },
]

await mkdir(OUT, { recursive: true })

for (const { file, size, purpose, scale } of TARGETS) {
  const svg = Buffer.from(markup({ purpose, scale }))
  await sharp(svg, { density: 384 })
    .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toFile(path.join(OUT, file))
  console.log(`✓ public/icons/${file} (${size}×${size}, ${purpose})`)
}
