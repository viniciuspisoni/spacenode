'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import ForceDarkScope from '@/lib/theme/ForceDarkScope'
import { Logo } from '@/components/brand'
import { clamp, useInView, useScrollProgress } from '@/components/landing3/hooks'
import { FREE_SIGNUP_NODES } from '@/lib/plans'
import { PLUGIN_VERSION, PLUGIN_RBZ_PATH } from '@/lib/sketchup/plugin-release'
import { SUPPORT_EMAIL, SUPPORT_WHATSAPP_URL } from '@/lib/support'
import styles from './SketchUpLanding.module.css'

// Página pública do plugin — /sketchup, na identidade da LP do 3.0 (/3):
// preto, Geist 600 com tracking negativo, eyebrow em caixa alta cinza, listas
// com hairline, blocos que se revelam ao entrar e CTA em pílula branca. A LP do
// 3.0 termina em "Sem sair do SketchUp. Conhecer o plugin →", e esta página
// abre com a mesma frase.
//
// Continua sem imagem (decisão do dono em 10/09/2026): só tipografia.
// A metadata fica no server component app/sketchup/page.tsx.

const SIGNUP = '/login?mode=signup&next=%2Fapp%2Fgenerate'

const MANIFESTO = 'A extensão captura a vista atual e manda junto o que só quem está dentro do modelo tem: geometria, sol, lente, materiais. O render volta sem exportar nada.'

const USE = [
  { n: '01', title: 'Enquadre.', text: 'Abra o seu modelo e enquadre a vista, como faria para um print.' },
  { n: '02', title: 'Clique.', text: 'Em Renderizar, na barra da SpaceNode. Sem exportar, sem trocar de janela.' },
  { n: '03', title: 'Pronto.', text: 'O render volta na mesma janela, ao lado do modelo.' },
] as const

// Cada linha responde "por que de dentro do SketchUp e não do navegador?".
// Uma frase, um fato — nada aqui é promessa. As condições de verdade
// (plugin 2.0.0, Renderizar 3.0 como padrão e os clássicos a um clique):
// - viewport/higiene: main.rb tira arestas sketchy, névoa, guias e seção.
// - material: no 3.0 a vista é lida (superfícies com nome) e render3.rb
//   manda a TEXTURA do material do modelo como amostra da superfície (até
//   4), sem recorte. Só no 3.0 — daí o "No Renderizar 3.0".
// - lente e altura do olho: modelFacts nos dois caminhos; o sol só com a
//   luz Original (render3/prompt.ts) ou "Preservar Original" (prompts.ts),
//   daí o "com a luz original", não "sempre".
// - arquivo: no 3.0 trava os ajustes (motor, luz, luminárias, texto e
//   amostras); nos clássicos, semente + presets. Os dois viajam no .skp.
const FEATURES = [
  { title: 'A vista vira o render.', body: 'Captura direto do viewport. Arestas sketchy, névoa, guias e grade de seção ficam fora da imagem que a IA vê.' },
  { title: 'O material vem do modelo.', body: 'No Renderizar 3.0, a textura que você aplicou no SketchUp vira a amostra da superfície. Nada para recortar.' },
  { title: 'Sol e lente reais.', body: 'Lente e altura do olho do modelo entram na geração; com a luz original, data, hora e local orientam as sombras.' },
  { title: 'Os ajustes ficam no arquivo.', body: 'Trave os ajustes de um render aprovado e eles viajam com o .skp. Quem abrir o arquivo herda os mesmos.' },
  { title: 'Cenas em lote.', body: 'Selecione as cenas e gere o caderno inteiro com os mesmos ajustes, uma cena depois da outra.' },
  { title: 'Espelhos de verdade.', body: 'Marque a face do espelho e o reflexo real entra em toda captura, calculado para a câmera daquele momento.' },
] as const

// O resto do painel: recursos ativos, mas não são o argumento desta página.
const PANEL = [
  { title: 'Enquadramento de fotógrafo', gloss: 'Proporção, lente, altura do olho, verticais niveladas.' },
  { title: 'Edição por instrução', gloss: 'Pinte a área, troque o material, veja o custo antes.' },
  { title: 'Render animado', gloss: 'Um take curto, salvo ao lado do .skp.' },
] as const

const FACTS = [
  { value: '2021+', label: 'SketchUp, no Windows e no macOS' },
  { value: '0', label: 'arquivos para exportar' },
  { value: '1 min', label: 'para instalar e conectar' },
  { value: String(FREE_SIGNUP_NODES), label: 'nodes grátis para testar, sem cartão' },
] as const

const INSTALL = [
  'Baixe o arquivo .rbz da extensão.',
  'No SketchUp: Window → Extension Manager → Install Extension.',
  'Abra a barra da SpaceNode e clique em Conectar.',
] as const

function Download({ className }: { className: string }) {
  return (
    <a href={PLUGIN_RBZ_PATH} className={className} download>
      Baixar a extensão
      <small>.rbz · v{PLUGIN_VERSION}</small>
    </a>
  )
}

function Hero() {
  return (
    <section className={styles.hero} aria-labelledby="skp-title">
      <div className={styles.heroTitle}>
        <p className={styles.heroBrand}>
          <Logo symbolSize={44} />
          <span className={styles.heroTag}>Plugin oficial</span>
        </p>
        <h1 id="skp-title">Sem sair{' '}<br />do SketchUp.</h1>
        <div className={styles.heroActions}>
          <Download className={styles.cta} />
          <a href="#instalar" className={styles.linkCta}>Como instalar <span aria-hidden="true">↓</span></a>
        </div>
      </div>
      <div className={styles.heroMeta}>
        <span>Extensão oficial · v{PLUGIN_VERSION}</span>
        <span>SketchUp 2021+ · Windows e macOS · usa os nodes da sua conta</span>
      </div>
    </section>
  )
}

function Manifesto() {
  const ref = useRef<HTMLElement>(null)
  const p = useScrollProgress(ref, 'pass')
  const words = MANIFESTO.split(' ')
  const lit = p * 1.25 * words.length
  return (
    <section ref={ref} className={styles.manifesto}>
      <p>
        {words.map((word, i) => (
          <span key={i} style={{ opacity: clamp(lit - i) * 0.82 + 0.18 }}>{word} </span>
        ))}
      </p>
    </section>
  )
}

function Use() {
  const [ref, seen] = useInView<HTMLElement>()
  return (
    <section ref={ref} className={`${styles.steps} ${seen ? styles.seen : ''}`} aria-label="Como funciona">
      <p className={styles.eyebrow}>Como funciona</p>
      <div className={styles.stepsGrid}>
        {USE.map((step, i) => (
          <article key={step.n} className={styles.step} style={{ transitionDelay: `${i * 120}ms` }}>
            <span className={styles.stepN}>{step.n}</span>
            <h3>{step.title}</h3>
            <p>{step.text}</p>
          </article>
        ))}
      </div>
    </section>
  )
}

function Features() {
  const [ref, seen] = useInView<HTMLElement>()
  const rows = useRef<Array<HTMLLIElement | null>>([])
  const [active, setActive] = useState(-1)
  useEffect(() => {
    // A linha que cruza a faixa central da tela acende (funciona sem hover).
    const io = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) setActive(rows.current.indexOf(entry.target as HTMLLIElement))
      }
    }, { rootMargin: '-45% 0px -45% 0px' })
    rows.current.forEach(row => row && io.observe(row))
    return () => io.disconnect()
  }, [])
  return (
    <section ref={ref} className={`${styles.features} ${seen ? styles.seen : ''}`} aria-labelledby="skp-features">
      <p className={styles.eyebrow}>Dentro do modelo</p>
      <h2 id="skp-features" className={styles.title}>
        O que só a extensão faz.
        <span>Porque ela está dentro do SketchUp.</span>
      </h2>

      <ul className={styles.featureList}>
        {FEATURES.map((feature, i) => (
          <li
            key={feature.title}
            ref={el => { rows.current[i] = el }}
            className={`${styles.feature} ${active === i ? styles.featureActive : ''}`}
            style={{ transitionDelay: seen && active === -1 ? `${i * 70}ms` : '0ms' }}
          >
            <h3>{feature.title}</h3>
            <p>{feature.body}</p>
          </li>
        ))}
      </ul>

      <div className={styles.panel}>
        <p className={styles.eyebrow}>No mesmo painel</p>
        <ul className={styles.panelGrid}>
          {PANEL.map(item => (
            <li key={item.title} className={styles.panelItem}>
              <strong>{item.title}</strong>
              <span>{item.gloss}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

function Facts() {
  const [ref, seen] = useInView<HTMLElement>()
  return (
    <section ref={ref} className={`${styles.facts} ${seen ? styles.seen : ''}`} aria-label="A extensão em números">
      {FACTS.map((fact, i) => (
        <div key={fact.label} className={styles.fact} style={{ transitionDelay: `${i * 90}ms` }}>
          <strong>{fact.value}</strong>
          <span>{fact.label}</span>
        </div>
      ))}
    </section>
  )
}

function Install() {
  const [ref, seen] = useInView<HTMLElement>()
  return (
    <section ref={ref} id="instalar" className={`${styles.install} ${seen ? styles.seen : ''}`} aria-labelledby="skp-install">
      <p className={styles.eyebrow}>Instalar</p>
      <h2 id="skp-install">
        Um minuto.
        <span>Três passos.</span>
      </h2>
      <ol className={styles.installSteps}>
        {INSTALL.map((text, i) => (
          <li key={text} className={styles.step} style={{ transitionDelay: `${i * 120}ms` }}>
            <span className={styles.stepN}>0{i + 1}</span>
            <p>{text}</p>
          </li>
        ))}
      </ol>
      <Download className={styles.cta} />
      <p className={styles.note}>
        A conexão usa a sessão da sua conta no navegador: a senha nunca passa pelo plugin e o acesso expira junto com a sessão.
      </p>
    </section>
  )
}

function Close() {
  return (
    <section className={styles.close}>
      <h2>Renderize{' '}<br />de dentro.</h2>
      <a href={SIGNUP} className={styles.cta}>Criar conta grátis <span aria-hidden="true">→</span></a>
      <small>{FREE_SIGNUP_NODES} nodes grátis · sem cartão · em português</small>
    </section>
  )
}

export function SketchUpLanding() {
  return (
    <main className={styles.page}>
      <ForceDarkScope />
      <header className={styles.nav}>
        <Link href="/" aria-label="SpaceNode, página inicial" className={styles.navLogo}><Logo symbolSize={34} /></Link>
        <nav className={styles.navLinks}>
          <a href="/login?next=/app">Entrar</a>
          <a href={PLUGIN_RBZ_PATH} className={styles.navCta} download>Baixar o plugin</a>
        </nav>
      </header>
      <Hero />
      <Manifesto />
      <Use />
      <Features />
      <Facts />
      <Install />
      <Close />
      <footer className={styles.footer}>
        <span>© 2026 SpaceNode</span>
        <span>
          <a href="/termos">Termos</a> · <a href="/privacidade">Privacidade</a> · <a href={`mailto:${SUPPORT_EMAIL}`}>Contato</a> · <a href={SUPPORT_WHATSAPP_URL} target="_blank" rel="noopener noreferrer">WhatsApp</a>
        </span>
      </footer>
    </main>
  )
}
