// /2 — home anterior (pré-3.0), guardada para comparação ou rollback rápido.
// Fora do Google: a home oficial agora é a LP 3.0 em /.

import type { Metadata } from 'next'
import LegacyHome from './LegacyHome'

export const metadata: Metadata = {
  robots: { index: false, follow: false },
}

export default function Page() {
  return <LegacyHome />
}
