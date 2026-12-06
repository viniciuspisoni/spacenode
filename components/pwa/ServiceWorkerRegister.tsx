'use client'

import { useEffect } from 'react'

// Registra o service worker da PWA (public/sw.js). Fica no layout raiz porque
// o escopo do manifest é "/" — instalar a partir da landing ou de dentro do
// app dá no mesmo, e a tela offline vale para o site inteiro.
//
// Roda também em desenvolvimento: o worker não cacheia página nenhuma (só o
// shell de /offline.html), então não há versão velha para grudar, e é o que
// permite testar o fluxo de instalação localmente.
export default function ServiceWorkerRegister() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return

    // Depois do load: registrar durante o boot disputa banda com o próprio
    // app na primeira visita, que é a que mais importa.
    const register = () => {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/', updateViaCache: 'none' })
        .catch(() => {
          // Instalação da PWA é um extra — falhar aqui não pode quebrar o app
          // (acontece em aba anônima e com cookies de terceiros bloqueados).
        })
    }

    if (document.readyState === 'complete') {
      register()
    } else {
      window.addEventListener('load', register, { once: true })
      return () => window.removeEventListener('load', register)
    }
  }, [])

  return null
}
