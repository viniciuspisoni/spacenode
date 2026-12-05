// Service worker da PWA do SpaceNode.
//
// Faz DUAS coisas:
//  1. quando uma navegação falha por falta de rede, devolve /offline.html;
//  2. mostra os avisos de Web Push (vídeo do Animar pronto, Ampliar em 4K/8K
//     pronto) e, no clique, abre o Histórico no item certo — ver o fim do
//     arquivo e lib/push/*.
//
// Não há cache de páginas, de API nem das ferramentas — elas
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
      // O precache é um extra: se o CacheStorage falhar (cota, pressão de
      // disco, dados de site bloqueados), o worker instala mesmo assim. Sem
      // isto um addAll rejeitado derrubava o worker inteiro, em silêncio, e
      // com ele a tela offline E os avisos. Offline sem precache cai na
      // resposta de texto do handler de fetch.
      try {
        const cache = await caches.open(CACHE)
        // reload: ignora o cache HTTP para não congelar uma versão velha da
        // tela offline dentro do precache.
        await cache.addAll(PRECACHE.map((url) => new Request(url, { cache: 'reload' })))
      } catch {
        // segue sem a tela offline
      }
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
        const offline = await caches.match(OFFLINE_URL, { cacheName: CACHE }).catch(() => undefined)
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

// ── Avisos (Web Push) ───────────────────────────────────────────────────────
//
// O servidor manda (lib/push/send.ts) um JSON pequeno:
//   { v: 1, title, body, url, tag }
// Nunca vem nome de projeto nem imagem: o aviso aparece na tela de bloqueio.
//
// Todo push vira um aviso visível. O Safari (Mac e iPhone) cancela a
// inscrição de quem recebe push sem mostrar nada, e o Chrome mostra um
// genérico no lugar. Se a pessoa está olhando o app agora, o aviso sai sem
// som nem vibração.

const HISTORY_PATH = '/app/history'

// Cópia de APP_PATH_RE (lib/push/payload.ts). Um teste confere que as duas
// são iguais. Só caminhos do próprio app: nenhum aviso abre página externa.
const APP_PATH_RE = /^\/app(?:\/[A-Za-z0-9\-._~/]*)?(?:\?[A-Za-z0-9\-._~=&%]*)?$/

function safeAppPath(url) {
  return typeof url === 'string' && APP_PATH_RE.test(url) && url.indexOf('//') === -1 ? url : HISTORY_PATH
}

function text(value, max, fallback) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : fallback
}

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = {}
  }
  const title = text(data.title, 120, 'SpaceNode')
  const options = {
    body: text(data.body, 300, 'Seu trabalho terminou. Ele está no Histórico.'),
    icon: '/icons/icon-192.png',
    tag: text(data.tag, 80, 'spacenode'),
    lang: 'pt-BR',
    data: { url: safeAppPath(data.url) },
  }

  event.waitUntil(
    (async () => {
      let watching = false
      try {
        const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
        watching = windows.some((c) => c.focused && c.visibilityState === 'visible')
      } catch {
        watching = false
      }
      await self.registration.showNotification(title, { ...options, silent: watching })
    })(),
  )
})

function pathOf(url) {
  try {
    return new URL(url).pathname
  } catch {
    return ''
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const path = safeAppPath(event.notification.data && event.notification.data.url)
  const target = new URL(path, self.location.origin).href
  const targetPath = pathOf(target)

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const same = windows.find((c) => pathOf(c.url) === targetPath)
      if (same) {
        // Janela já no Histórico: leva ao item (lá não há trabalho em
        // andamento para perder). Janela já no Animar ou no Ampliar: só traz
        // para frente; recarregar perderia o que está sendo montado lá.
        if (targetPath === HISTORY_PATH && 'navigate' in same) {
          try {
            const navigated = await same.navigate(target)
            await (navigated || same).focus()
            return
          } catch {
            // janela fora do controle deste worker: abre outra abaixo
          }
        } else {
          try {
            await same.focus()
            return
          } catch {
            // sem permissão para focar: abre outra abaixo
          }
        }
      }
      // Qualquer outra tela aberta (um render pela metade, o Editar com
      // máscara) fica intacta: o destino abre em janela própria.
      await self.clients.openWindow(target)
    })(),
  )
})

// O navegador trocou a inscrição sozinho (expirou, rotação de chave no
// serviço de push). Reinscreve e avisa o servidor; sem isso os avisos param
// em silêncio até a próxima vez que a pessoa ativar na tela.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      let subscription = event.newSubscription || null
      if (!subscription) {
        const old = event.oldSubscription
        const key = old && old.options && old.options.applicationServerKey
        if (!key) return
        subscription = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        })
      }
      await fetch('/api/push/subscription', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: subscription.toJSON() }),
      })
    })().catch(() => {
      // Sem sessão ou sem rede: a tela reinscreve na próxima vez.
    }),
  )
})
