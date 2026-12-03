// /3 — landing de lançamento da SpaceNode 3.0.
//
// Casca server-side só com a metadata; a página é client (scroll).
// noindex enquanto o 3.0 não for lançado: a rota existe, mas não entra
// no Google nem em nenhum link da landing principal.

import type { Metadata } from 'next'
import { Lp3 } from '@/components/landing3/Lp3'

const TITLE = 'SpaceNode 3.0 — Do SketchUp ao real'
const DESCRIPTION = 'O render que lê o seu projeto antes de desenhar. Mesma câmera, mesma geometria, outra realidade.'

// A imagem de compartilhamento é o arquivo opengraph-image.jpg desta pasta (print e render
// lado a lado). Sem o openGraph/twitter aqui, o link herdaria título e texto da landing principal.
export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: 'https://spacenode.app/3',
    siteName: 'SpaceNode',
    locale: 'pt_BR',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: DESCRIPTION,
  },
  robots: { index: false, follow: false },
}

export default function Page() {
  return <Lp3 />
}
