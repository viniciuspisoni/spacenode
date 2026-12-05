'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

// Avisos de "ficou pronto" (Web Push) do lado do browser.
//
// Regra do produto: o pedido de permissão NUNCA aparece ao abrir uma página.
// Este hook só acorda com `active` verdadeiro, que as telas ligam DEPOIS de
// uma ação da pessoa (começar um vídeo, mandar ampliar em 4K/8K), e o prompt
// nativo só é chamado no clique em "Avisar".
//
// Estados:
//   hidden   nada a mostrar (sem suporte, servidor desligado, bloqueado antes,
//            dispensado há pouco)
//   ask      oferece "Avisar quando ficar pronto?"
//   working  pedindo permissão / inscrevendo
//   on       inscrito neste aparelho
//   blocked  a pessoa negou agora (o navegador não deixa perguntar de novo)
//   error    algo falhou; o resultado segue indo para o Histórico
//
// Suporte: Chrome/Edge/Firefox no computador, Safari no macOS 13+ e, no
// iPhone/iPad (iOS 16.4+), só com o SpaceNode na Tela de Início — no Safari
// comum do iPhone o PushManager não existe e o hook fica em hidden.

export type PushOptInState = 'hidden' | 'ask' | 'working' | 'on' | 'blocked' | 'error'

const ENDPOINT = '/api/push/subscription'
const DISMISS_KEY = 'spn:push-ask-dismissed-at'
const DISMISS_FOR_MS = 30 * 24 * 60 * 60 * 1000
const SW_READY_TIMEOUT_MS = 8_000

export function pushSupported(): boolean {
  return typeof window !== 'undefined' &&
    'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

function dismissedRecently(): boolean {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY))
    return Number.isFinite(at) && at > 0 && Date.now() - at < DISMISS_FOR_MS
  } catch {
    return false
  }
}

/** base64url → bytes (a chave pública VAPID que o subscribe() exige). */
function keyBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const b64 = base64Url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (base64Url.length % 4)) % 4)
  const raw = atob(b64)
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function sameKey(sub: PushSubscription, publicKey: string): boolean {
  const current = sub.options?.applicationServerKey
  if (!current) return true // navegador não expõe: assume a mesma
  const a = new Uint8Array(current)
  const b = keyBytes(publicKey)
  return a.length === b.length && a.every((v, i) => v === b[i])
}

async function workerRegistration(): Promise<ServiceWorkerRegistration | null> {
  try {
    const reg = (await navigator.serviceWorker.getRegistration('/')) ??
      (await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }))
    if (reg.active) return reg
    // subscribe() exige worker ativo: espera o ready, com teto.
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>(resolve => setTimeout(() => resolve(null), SW_READY_TIMEOUT_MS)),
    ])
  } catch {
    return null
  }
}

async function saveOnServer(sub: PushSubscription): Promise<boolean> {
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: sub.toJSON() }),
    })
    return res.ok
  } catch {
    return false
  }
}

export function usePushOptIn(active: boolean) {
  const [state, setState] = useState<PushOptInState>('hidden')
  const keyRef = useRef<string | null>(null)
  const regRef = useRef<ServiceWorkerRegistration | null>(null)

  useEffect(() => {
    if (!active || !pushSupported() || Notification.permission === 'denied') return
    let cancelled = false
    ;(async () => {
      const res = await fetch(ENDPOINT, { cache: 'no-store' }).catch(() => null)
      const data = res?.ok ? await res.json().catch(() => null) as { enabled?: boolean; publicKey?: string | null } | null : null
      if (cancelled || !data?.enabled || typeof data.publicKey !== 'string') return
      keyRef.current = data.publicKey

      const reg = await workerRegistration()
      if (cancelled || !reg) return
      regRef.current = reg

      const existing = await reg.pushManager.getSubscription().catch(() => null)
      if (existing && Notification.permission === 'granted') {
        if (sameKey(existing, data.publicKey)) {
          // Já inscrito. Regrava em silêncio: mantém a linha no dono atual
          // (outra conta pode ter entrado neste navegador) e repõe a que o
          // servidor apagou por expirar.
          const ok = await saveOnServer(existing)
          if (!cancelled) setState(ok ? 'on' : 'hidden')
          return
        }
        // Chave VAPID trocada no servidor: a inscrição antiga não serve mais.
        await existing.unsubscribe().catch(() => false)
      }
      if (cancelled || dismissedRecently()) return
      setState('ask')
    })()
    return () => { cancelled = true }
  }, [active])

  const enable = useCallback(async () => {
    const publicKey = keyRef.current
    if (!publicKey) return
    setState('working')
    try {
      // Primeira coisa do clique, antes de qualquer await: o Safari só
      // mostra o pedido de permissão dentro do gesto da pessoa.
      const permission = await Notification.requestPermission()
      if (permission === 'denied') { setState('blocked'); return }
      if (permission !== 'granted') { setState('ask'); return }

      const reg = regRef.current ?? await workerRegistration()
      if (!reg) { setState('error'); return }
      const sub = (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }))
      setState(await saveOnServer(sub) ? 'on' : 'error')
    } catch {
      setState('error')
    }
  }, [])

  const dismiss = useCallback(() => {
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())) } catch { /* modo privado */ }
    setState('hidden')
  }, [])

  return { state, enable, dismiss }
}
