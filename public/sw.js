// Service worker da PWA do SpaceNode.
//
// Faz UMA coisa: quando uma navegação falha por falta de rede, devolve
// /offline.html. Não há cache de páginas, de API nem das ferramentas — elas
// rodam na nuvem e exigem conexão, e guardar HTML autenticado no disco
// arriscaria servir a tela de um usuário para outro no mesmo navegador.
//
// Consequências disso, de propósito:
//  - requisições que não são navegação (RSC, /api, Supabase, Storage) passam
//    direto, sem o worker tocar nelas — sessão e cookies seguem o caminho
//    normal;
//  - POST (ex.: /auth/signout) nunca é interceptado;
//  - o app instalado sempre mostra a versão mais recente, sem invalidação.
//
// O handler de fetch também é o que torna o app instalável: o Chrome exige que
// o worker responda algo válido offline.

// ATENÇÃO: mexeu em offline.html (ou em qualquer item do PRECACHE)? Suba a
// versão aqui. É a mudança do sw.js que faz o browser reinstalar o worker e
// rebuscar o precache — sem isso a tela offline antiga fica no disco de quem
// já visitou o site.
const CACHE = 'spacenode-shell-v1'
const OFFLINE_URL = '/offline.html'

// Só o indispensável para a tela offline renderizar com a cara da marca.
const PRECACHE = [OFFLINE_URL, '/fonts/geist-latin.woff2', '/icons/icon-192.png']

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE)
      // reload: ignora o cache HTTP para não congelar uma versão velha da
      // tela offline dentro do precache.
      await cache.addAll(PRECACHE.map((url) => new Request(url, { cache: 'reload' })))
      // Sem espera: o worker novo assume na próxima navegação. Como nada de
      // conteúdo é cacheado, não há risco de mistura entre versões.
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))

      // Navigation preload: o browser dispara a requisição em paralelo ao
      // boot do worker, então ter service worker não custa latência.
      if (self.registration.navigationPreload) {
        await self.registration.navigationPreload.enable()
      }

      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event

  // Só navegações GET de primeira mão. Todo o resto é deixado em paz.
  if (request.method !== 'GET' || request.mode !== 'navigate') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  // Rotas de autenticação e API nunca passam pelo worker, nem para o
  // fallback: um redirect de OAuth precisa chegar intacto ao browser.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/')) return

  event.respondWith(
    (async () => {
      try {
        const preloaded = await event.preloadResponse
        if (preloaded) return preloaded
        return await fetch(request)
      } catch {
        // Só cai aqui quando a rede falha de verdade (offline, DNS, timeout).
        // Erro HTTP do servidor (500, 503) não lança e segue para a página.
        const cache = await caches.open(CACHE)
        const offline = await cache.match(OFFLINE_URL)
        return (
          offline ||
          new Response('Sem conexão.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          })
        )
      }
    })(),
  )
})
