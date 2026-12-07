'use client'

// ── Raiz do Nodi ──────────────────────────────────────────────────────────────
//
// Montada uma vez no layout autenticado (app/app/layout.tsx, atrás do flag
// NODI_ENABLED). Responsável pelo que é "casco": botão flutuante, abrir/fechar,
// contexto de página (rota + enriquecimento opcional via evento), teclado
// (Esc fecha, foco volta pro botão) e persistência da conversa na sessão.
//
// O conteúdo do painel mora em NodiPanel. Estilos: seção "Nodi" do globals.css.
//
// Eventos de janela (lib/nodi/events.ts): NODI_OPEN_EVENT abre — com
// { kbId, title } já responde aquela dúvida da base (o "Como usar" usa isso);
// NODI_CLOSED_EVENT avisa quando fecha e se foi a pessoa (×, minimizar, Esc)
// ou uma ação que navega — o "Como usar" só retoma no primeiro caso.

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { deriveNodiContext } from '@/lib/nodi/context'
import {
  NODI_CLOSED_EVENT, NODI_CONTEXT_EVENT, NODI_OPEN_EVENT, readOpenDetail,
  type NodiClosedDetail,
} from '@/lib/nodi/events'
import type { NodiContext } from '@/lib/nodi/types'
import NodiAvatar from './NodiAvatar'
import NodiPanel, { type NodiAskRequest } from './NodiPanel'

export { NODI_CONTEXT_EVENT, NODI_OPEN_EVENT }

export default function NodiRoot() {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [extra, setExtra] = useState<Record<string, string>>({})
  // Dúvida da base pedida por quem abriu o painel (nonce: a mesma dúvida pode vir de novo).
  const [request, setRequest] = useState<NodiAskRequest | null>(null)
  const launcherRef = useRef<HTMLButtonElement | null>(null)

  // Contexto derivado da rota + extras registrados pela página atual.
  const context: NodiContext = {
    ...deriveNodiContext(pathname ?? '/app'),
    extra: Object.keys(extra).length ? extra : undefined,
  }

  // Página muda → extras da página anterior deixam de valer. Reset durante o
  // render (padrão "adjust state when props change" do React — sem efeito).
  const [extraPath, setExtraPath] = useState(pathname)
  if (extraPath !== pathname) {
    setExtraPath(pathname)
    setExtra({})
  }

  useEffect(() => {
    const onOpen = (e: Event) => {
      const { kbId, title } = readOpenDetail(e)
      if (kbId) setRequest(prev => ({ kbId, title, nonce: (prev?.nonce ?? 0) + 1 }))
      setOpen(true)
    }
    const onContext = (e: Event) => {
      const detail = (e as CustomEvent<Record<string, unknown>>).detail
      if (!detail || typeof detail !== 'object') return
      const clean: Record<string, string> = {}
      for (const [k, v] of Object.entries(detail).slice(0, 8)) {
        if (typeof v === 'string' && v.length <= 120) clean[String(k).slice(0, 32)] = v
      }
      if (Object.keys(clean).length) setExtra(prev => ({ ...prev, ...clean }))
    }
    window.addEventListener(NODI_OPEN_EVENT, onOpen)
    window.addEventListener(NODI_CONTEXT_EVENT, onContext as EventListener)
    return () => {
      window.removeEventListener(NODI_OPEN_EVENT, onOpen)
      window.removeEventListener(NODI_CONTEXT_EVENT, onContext as EventListener)
    }
  }, [])

  // reason 'user' = a pessoa fechou (×, minimizar, Esc). Sem ela, foi uma ação
  // do painel que navega para outra tela.
  const close = useCallback((reason?: 'user') => {
    setOpen(false)
    window.dispatchEvent(new CustomEvent<NodiClosedDetail>(NODI_CLOSED_EVENT, { detail: { byUser: reason === 'user' } }))
    // devolve o foco pro botão — leitor de tela/teclado não fica perdido
    requestAnimationFrame(() => launcherRef.current?.focus())
  }, [])

  // Esc fecha o painel (ouvinte global só enquanto aberto). O "Como usar" não
  // roda junto: ele sai da tela enquanto o painel está aberto e volta depois.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close('user')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  return (
    <>
      {!open && (
        <button
          ref={launcherRef}
          type="button"
          className="spn-nodi-launcher"
          data-tour="nodi"
          aria-label="Nodi — assistente da SpaceNode"
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          <NodiAvatar size={26} />
        </button>
      )}
      {open && <NodiPanel context={context} onClose={close} request={request} />}
    </>
  )
}
