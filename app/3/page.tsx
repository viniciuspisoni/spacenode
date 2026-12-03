// /3 — landing de lançamento da SpaceNode 3.0.
//
// Casca server-side só com a metadata; a página é client (scroll).
// noindex enquanto o 3.0 não for lançado: a rota existe, mas não entra
// no Google nem em nenhum link da landing principal.

import type { Metadata } from 'next'
import { Lp3 } from '@/components/landing3/Lp3'

export const metadata: Metadata = {
  title: 'SpaceNode 3.0 — Do SketchUp ao real',
  description: 'O render que lê o seu projeto antes de desenhar. Mesma câmera, mesma geometria, outra realidade.',
  robots: { index: false, follow: false },
}

export default function Page() {
  return <Lp3 />
}
