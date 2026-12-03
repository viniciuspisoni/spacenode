// Movimento compartilhado da identidade 3.0: a LP do 3.0 (/3) e a página do
// plugin (/sketchup) revelam blocos ao entrar e acendem texto com o scroll.

import { useEffect, useRef, useState, type RefObject } from 'react'

export const clamp = (v: number) => Math.min(1, Math.max(0, v))

/** Progresso 0→1 de um bloco alto enquanto ele atravessa a viewport. */
export function useScrollProgress(ref: RefObject<HTMLElement | null>, mode: 'sticky' | 'pass' = 'sticky') {
  const [progress, setProgress] = useState(0)
  useEffect(() => {
    let frame = 0
    const update = () => {
      frame = 0
      const el = ref.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const vh = window.innerHeight
      const p = mode === 'sticky'
        ? -rect.top / Math.max(1, rect.height - vh)
        : (vh * 0.85 - rect.top) / Math.max(1, rect.height + vh * 0.2)
      setProgress(clamp(p))
    }
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update) }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [ref, mode])
  return progress
}

/** Revela uma vez ao entrar na tela. */
export function useInView<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setSeen(true); io.disconnect() }
    }, { threshold: 0.2 })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return [ref, seen] as const
}
