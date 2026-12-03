import type { Metadata } from 'next'
import { SketchUpLanding } from '@/components/sketchup/SketchUpLanding'

// Casca server-side da página do plugin: só a metadata mora aqui. O
// conteúdo é Client Component (revelação e texto que acende com o scroll,
// na identidade da LP do 3.0) — ver components/sketchup/SketchUpLanding.tsx.

export const metadata: Metadata = {
  title: 'SpaceNode para SketchUp',
  description:
    'Renderize suas vistas do SketchUp com o motor de fidelidade da SpaceNode — sem sair do modelo. Extensão oficial para SketchUp 2021 ou superior.',
}

export default function SketchUpPage() {
  return <SketchUpLanding />
}
