'use client'

// Abre o guia de boas-vindas no próprio dashboard (o WelcomeTour escuta o evento).

import { TOUR_START_EVENT } from '@/components/app/WelcomeTour'

export default function GuideButton({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <button type="button" className={className} onClick={() => window.dispatchEvent(new Event(TOUR_START_EVENT))}>
      {children}
    </button>
  )
}
