import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { ThemeProvider } from "@/lib/theme/ThemeProvider";
import { GlassIntensityProvider } from "@/lib/theme/GlassIntensityProvider";
import UtmCapture from "@/components/marketing/UtmCapture";
import GoogleTag from "@/components/GoogleTag";
import MetaPixel from "@/components/analytics/MetaPixel";
import ConsentBanner from "@/components/analytics/ConsentBanner";
import InstallCapture from "@/components/pwa/InstallCapture";
import ServiceWorkerRegister from "@/components/pwa/ServiceWorkerRegister";
import "./globals.css";

// Geist served from local woff2 — avoids the network fetch that next/font/google
// performs at build time (fails in offline CI and restricted environments).
// Source: node_modules/next/dist/esm/next-devtools/server/font/
const geist = localFont({
  src: [
    { path: "../public/fonts/geist-latin.woff2",     weight: "100 900", style: "normal" },
    { path: "../public/fonts/geist-latin-ext.woff2", weight: "100 900", style: "normal" },
  ],
  variable: "--font-geist",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://spacenode.app"),
  // Nome curto do app instalado (Windows/macOS lêem o manifest; o Safari do
  // macOS usa este applicationName). O <link rel="manifest"> quem injeta é o
  // próprio Next, por causa de app/manifest.ts.
  applicationName: "SpaceNode",
  appleWebApp: {
    capable: true,
    title: "SpaceNode",
    statusBarStyle: "black-translucent",
  },
  title: "SpaceNode · Visualize seus projetos",
  description:
    "Renderize, explore e apresente projetos de arquitetura e interiores em um só lugar. Ferramentas de visualização desenvolvidas para respeitar a intenção de quem projeta.",
  keywords: [
    "render arquitetura",
    "IA para arquitetura",
    "visualização arquitetônica",
    "render para arquitetos",
    "renderização com IA",
    "arquitetura e interiores",
    "design de interiores",
    "SpaceNode",
  ],
  authors: [{ name: "SpaceNode" }],
  openGraph: {
    title: "SpaceNode · Visualize seus projetos",
    description:
      "Renderize, explore e apresente projetos de arquitetura e interiores em um só lugar.",
    url: "https://spacenode.app",
    siteName: "SpaceNode",
    locale: "pt_BR",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "SpaceNode · Visualize seus projetos",
    description:
      "Renderize, explore e apresente projetos de arquitetura e interiores em um só lugar.",
  },
  robots: {
    index: true,
    follow: true,
  },
};

export const viewport: Viewport = {
  themeColor: "#151618",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR" className={geist.variable} suppressHydrationWarning>
      <head>
        {/* Anti-flash de tema, antes do primeiro paint. As rotas sempre
            escuras entram na exceção: a landing, as LPs de campanha e todo
            o namespace /sketchup (a página do plugin, a de conexão e a de
            pareamento — o painel dentro do SketchUp é escuro, e a página
            que o vende é preta, na identidade da LP do 3.0).

            Mesma ideia pra --glass-intensity: sem isto, quem salvou um
            valor longe do meio veria o vidro "saltar" da receita padrão
            (0.5, o :root de app/globals.css) pro valor salvo assim que o
            GlassIntensityProvider montasse. */}
        <script dangerouslySetInnerHTML={{__html: `try{var t=localStorage.getItem('theme');var light=t==='light'||((t===null||t==='system')&&window.matchMedia('(prefers-color-scheme: light)').matches);if(location.pathname==='/'||location.pathname.indexOf('/lp/')===0||location.pathname.indexOf('/sketchup')===0)light=false;document.documentElement.classList.toggle('light',light);var g=localStorage.getItem('glassIntensity');if(g!==null){var gn=parseFloat(g);if(!isNaN(gn))document.documentElement.style.setProperty('--glass-intensity',String(Math.max(0,Math.min(1,gn))))}}catch(e){}`}} />
        {/* Guarda o beforeinstallprompt, que dispara antes da hidratação. */}
        <InstallCapture />
      </head>
      <body className="antialiased">
        {/* Captura first-party de UTMs/click-ids em cookie (sem terceiros) —
            só grava quando a URL traz parâmetros de campanha. */}
        <UtmCapture />
        <ThemeProvider>
          <GlassIntensityProvider>{children}</GlassIntensityProvider>
        </ThemeProvider>
        <ServiceWorkerRegister />
        <GoogleTag />
        <MetaPixel />
        <ConsentBanner />
      </body>
    </html>
  );
}
