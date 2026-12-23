// Página inicial: a landing da SpaceNode 3.0 (antes em /3, que agora redireciona
// para cá pelo next.config.ts). A landing anterior saiu do ar em 07/12/2026.
//
// Casca server-side só com a metadata; a página é client (scroll).

import type { Metadata } from 'next'
import { Lp3 } from '@/components/landing3/Lp3'
import { quasar35FlagOn } from '@/lib/render3/access'

const TITLE = 'SpaceNode 3.0 — Do SketchUp ao real'
const DESCRIPTION = 'O render que lê o seu projeto antes de desenhar. Mesma câmera, mesma geometria, outra realidade.'

// A imagem de compartilhamento é o arquivo app/opengraph-image.jpg (print e render lado a
// lado). O openGraph/twitter daqui sobrescreve o título e o texto padrão do app/layout.tsx.
export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: '/' },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: 'https://spacenode.app',
    siteName: 'SpaceNode',
    locale: 'pt_BR',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: DESCRIPTION,
  },
}

export default function Page() {
  return <Lp3 quasar35={quasar35FlagOn()} />
}
