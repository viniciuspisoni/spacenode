// / — landing principal da SpaceNode (3.0).
//
// Até 07/12/2026 esta LP vivia em /3 (lançamento da 3.0); agora é a home.
// /3 redireciona para cá (next.config.ts) e a home anterior ficou em /2 (noindex).
//
// Fica no route group (home) para que o opengraph-image.jpg desta pasta (print e render
// lado a lado) vença o app/opengraph-image.tsx da raiz, que segue valendo para as
// demais páginas sem imagem própria.

import type { Metadata } from 'next'
import { Lp3 } from '@/components/landing3/Lp3'

const TITLE = 'SpaceNode 3.0 — Do SketchUp ao real'
const DESCRIPTION = 'O render que lê o seu projeto antes de desenhar. Mesma câmera, mesma geometria, outra realidade.'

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
  return <Lp3 />
}
