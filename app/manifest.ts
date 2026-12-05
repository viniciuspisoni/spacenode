import type { MetadataRoute } from 'next'

// Web App Manifest — servido em /manifest.webmanifest, e o <link rel="manifest">
// é injetado pelo Next automaticamente por este arquivo existir (não adicionar
// à mão em app/layout.tsx).
//
// Escopo: a PWA é o app inteiro (scope "/"), mas abre no /app. Sem sessão o
// proxy.ts redireciona para /login e o fluxo segue igual ao do navegador — a
// janela instalada compartilha os cookies do perfil, então quem já estava
// logado entra direto.
export default function manifest(): MetadataRoute.Manifest {
  return {
    // id fixo: é a chave que Windows/macOS usam para reconhecer a instalação
    // entre atualizações. Mudar depois cria um segundo app instalável.
    id: '/',
    name: 'SpaceNode',
    short_name: 'SpaceNode',
    description:
      'Visualização arquitetônica com IA que respeita seu projeto — do estudo ao material de apresentação.',
    lang: 'pt-BR',
    dir: 'ltr',
    start_url: '/app',
    scope: '/',
    display: 'standalone',
    // minimal-ui como degrau intermediário: se o navegador não honrar
    // standalone, ainda abre em janela própria em vez de cair para aba.
    display_override: ['standalone', 'minimal-ui'],
    orientation: 'any',
    // Mesmos valores do tema escuro do app: --color-bg no splash e o
    // themeColor do viewport na barra de título.
    background_color: '#0a0a0a',
    theme_color: '#1a1a1a',
    categories: ['productivity', 'graphics', 'design'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    // Jump list da barra de tarefas (Windows) e menu do ícone no Dock (macOS).
    shortcuts: [
      {
        name: 'Renderizar',
        short_name: 'Renderizar',
        description: 'Transformar um print do projeto em imagem final',
        url: '/app/generate',
        icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: 'Meus Spaces',
        short_name: 'Spaces',
        description: 'Abrir os projetos com DNA visual salvo',
        url: '/app/spaces',
        icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: 'Histórico',
        short_name: 'Histórico',
        description: 'Ver as imagens geradas',
        url: '/app/history',
        icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
      },
    ],
  }
}
