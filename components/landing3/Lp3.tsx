'use client'

import { useEffect, useRef, useState } from 'react'
import ForceDarkScope from '@/lib/theme/ForceDarkScope'
import { Logo } from '@/components/brand'
import { BeforeAfter } from '@/components/landing/BeforeAfter'
import { ANNUAL_BILLING_ENABLED, ANNUAL_DISCOUNT_PERCENT, FREE_SIGNUP_NODES, SELLABLE_PLANS, type BillingCycle } from '@/lib/plans'
import { planSignupPath } from '@/lib/analytics/attribution'
import { NODES_ROLLOVER_COPY_LANDING } from '@/lib/billing/nodes'
import { RENDER3_ENGINES } from '@/lib/render3/config'
import { animar3Nodes } from '@/lib/animar3/engines'
import { track } from '@/lib/analytics/client'
import LpViewPing from '@/components/marketing/LpViewPing'
import styles from './Lp3.module.css'
import { clamp, useInView, useScrollProgress } from './hooks'
import { OFFICES, PAIRS, SHOTS, shotBase, shotSrc, shotSrcSet, type Office, type Shot } from './galeria'

const SIGNUP = '/login?mode=signup&next=%2Fapp%2Fgenerate'

// Nodes de um render no Rigel 3.0, o motor padrão (1 imagem em 2K), lidos do
// catálogo (lib/render3/config.ts) para a LP nunca divergir da tela.
const RIGEL_NODES = RENDER3_ENGINES.rigel.nodes
const rendersFor = (nodes: number) => Math.floor(nodes / RIGEL_NODES).toLocaleString('pt-BR')

// O Motion é o plano de vídeo: a estimativa dele é em vídeos de 5 s no
// Polaris 3.0 (o motor padrão do Animar 3.0), também lida do catálogo.
const POLARIS_5S_NODES = animar3Nodes('polaris', '5')
const videosFor = (nodes: number) => Math.floor(nodes / POLARIS_5S_NODES).toLocaleString('pt-BR')
const HAS_MOTION = SELLABLE_PLANS.some(p => p.id === 'motion')

// Só números que o 3.0 entrega (dono, 03/12/2026). Os motores do 3.0 saem em 2K e o tempo
// deles ainda não foi medido em produção: o "~30 s" e o "4K" eram dos motores clássicos.
// Quando houver mediana de duration_ms dos motores 3.0, o tempo pode voltar como número
// curto (ex.: "~40 s"); palavra longa não cabe na coluna e invade o fato vizinho.
const FACTS = [
  { value: '4', label: 'motores 3.0 para escolher o resultado' },
  { value: '2K', label: 'pronto para apresentar ao cliente' },
  { value: '0', label: 'GPU, instalação ou comando de IA' },
  { value: String(FREE_SIGNUP_NODES), label: 'nodes grátis para testar, sem cartão' },
] as const

// Nodes dos outros motores 3.0, do mesmo catálogo.
const ENGINE_NODES = {
  antares: RENDER3_ENGINES.antares.nodes,
  sirius: RENDER3_ENGINES.sirius.nodes, vega: RENDER3_ENGINES.vega3.nodes,
} as const
/** Saída em 4K (uhd): só nos motores que geram nativo. */
const ENGINE_NODES_4K = {
  antares: RENDER3_ENGINES.antares.uhd?.nodes,
  vega: RENDER3_ENGINES.vega3.uhd?.nodes,
} as const

// Perguntas do lançamento (03/12/2026). O seletor de motores do app não tem descrição para
// não direcionar a escolha (dono, 02/12): aqui também só nome e preço, sem "melhor para X".
// `quasar35`: com a chave ligada, o Quasar 3.5 ocupa o lugar do Quasar 3.0 (mesmo preço).
const faqsFor = (quasar35: boolean) => {
  const google = quasar35 ? RENDER3_ENGINES.quasar35 : RENDER3_ENGINES.altair
  // Com o 3.5 na lista, "motores 3.0" e os nomes sem número deixam de servir.
  const engines = quasar35 ? 'motores' : 'motores 3.0'
  const with4k = quasar35 ? `Antares 3.0, ${google.name}` : 'Antares, Quasar'
  return [
  {
    q: 'O que muda no 3.0?',
    a: 'Antes de gerar, a SpaceNode lê o print: cada superfície, cada material e de onde vem a luz. O render sai dessa leitura, preso à sua câmera, com a exposição ajustada ao original. Na mesma tela você escolhe a luz (original, dia, entardecer ou noite) e pode trocar o material de qualquer superfície lida, inclusive mandando a foto de uma amostra.',
  },
  {
    q: 'Qual motor escolher?',
    a: `São cinco ${engines}, todos em 2K: Rigel 3.0 (${RIGEL_NODES} nodes por render), Antares 3.0 e ${google.name} (${ENGINE_NODES.antares} nodes cada), Sirius 3.0 e Vega 3.0 (${ENGINE_NODES.sirius} nodes cada). ${with4k} e Vega 3.0 também geram direto em 4K (${ENGINE_NODES_4K.antares}, ${google.uhd?.nodes} e ${ENGINE_NODES_4K.vega} nodes). Cada um interpreta o projeto do seu jeito. Renderize o mesmo print em mais de um e fique com o que combina com a sua apresentação.`,
  },
  {
    q: 'Os motores anteriores continuam?',
    a: 'Sim. Os motores clássicos seguem no app, a um clique da tela do 3.0, com os mesmos nomes de sempre.',
  },
  {
    q: 'O render vai mudar o meu projeto?',
    a: 'A 3.0 lê o print antes de gerar e confere câmera e exposição contra o original. Ainda assim, a IA pode alterar detalhes: compare com o print antes de levar ao cliente, como nos exemplos desta página.',
  },
  {
    q: 'Preciso entender de IA?',
    a: 'Não. Você escolhe o motor pelo resultado, sem escrever comando. Quais modelos rodam por trás de cada motor e de cada recurso é a SpaceNode que testa e decide, com projetos reais.',
  },
  {
    q: 'Funciona com o que eu já uso?',
    a: 'Sim. Qualquer print serve de base: SketchUp, Revit, ArchiCAD, Blender ou outro modelador. Roda no navegador, sem instalar nada. Para SketchUp há também o plugin oficial.',
  },
  {
    q: 'Posso testar sem cartão?',
    a: `Sim. O cadastro dá ${FREE_SIGNUP_NODES} nodes grátis, sem cartão, o bastante para ≈ ${rendersFor(FREE_SIGNUP_NODES)} renders no Rigel 3.0. O teste não vira assinatura sozinho: para continuar, você escolhe um plano e confirma a compra.`,
  },
  {
    q: 'As imagens são minhas?',
    a: 'São. Use em apresentações, portfólio, redes sociais e impressão. Os renders do 3.0 saem em 2K; para imprimir grande, o Ampliar aumenta a resolução.',
  },
  ] as const
}

const brl = (value: number) => `R$ ${value.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}`

// Empresas cujas tecnologias rodam dentro da SpaceNode. Só nomes em texto,
// sem logo: evita guia de marca de cada uma e mantém a página tipográfica.
// Só o nome da empresa: qual modelo dela roda em qual recurso da SpaceNode não
// aparece na página nem no código que vai para o navegador, porque essa
// combinação é parte do diferencial (dono, 07/12/2026). Entram as empresas cujas
// tecnologias rodam no 3.0 ou nos recursos em uso; módulos antigos não contam.
const COMPANIES = [
  'Google',
  'OpenAI',
  'Anthropic',
  'Microsoft',
  'Meta',
  'ByteDance',
  'Kling AI',
  'Topaz Labs',
] as const

const STEPS = [
  { n: '01', title: 'Lê.', text: 'Antes do primeiro pixel, a IA descreve o seu print: cada superfície, cada material, cada luminária, de onde vem a luz.' },
  { n: '02', title: 'Gera.', text: 'O render sai a partir dessa leitura, preso à sua câmera e à sua geometria.' },
  { n: '03', title: 'Confere.', text: 'A SpaceNode compara o enquadramento e a exposição com o print original. Você confere os detalhes antes de apresentar ao cliente.' },
] as const

const PAIR_SHOTS = PAIRS.map(key => SHOTS.find(s => s.key === key)).filter((s): s is Shot => !!s)

// A imagem inicial da página, escolhida pelo dono em 01/12/2026: render da
// ENNE Arquitetura e Interiores (Natália Maggi). O print que a gerou aparece
// mais abaixo, na cortina da seção Reveal.
// Na tela em retrato a imagem cobre a altura e só uma faixa de ~1/5 da largura aparece:
// o recorte "-retrato" (945 × 1181, a partir de x=937, no ponto de foco de 58%) tem a
// mesma nitidez com um terço do peso. Recortes gerados com sharp a partir dos originais.
const PORTRAIT = '(max-aspect-ratio: 4/5)'

/** Render e o print que o gerou, no mesmo enquadramento, cada um com o recorte em retrato. */
interface CurtainPair {
  render: string
  renderPortrait: string
  base: string
  basePortrait: string
  scene: string
}

const HERO = {
  render: '/lp3/cozinha-jantar.webp',
  renderPortrait: '/lp3/cozinha-jantar-retrato.webp',
  base: '/lp3/cozinha-jantar-base.webp',
  basePortrait: '/lp3/cozinha-jantar-base-retrato.webp',
  scene: 'Cozinha com jantar',
  credit: 'ENNE Arquitetura e Interiores',
} satisfies CurtainPair & { credit: string }

// O render embaixo e o print por cima, recortado pela cortina: `print` 0 mostra só o
// render, 1 só o print. A linha branca marca a borda enquanto a cortina anda.
function Curtain({ pair, print }: { pair: CurtainPair; print: number }) {
  return (
    <>
      <picture>
        <source media={PORTRAIT} srcSet={pair.renderPortrait} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className={styles.heroImg} src={pair.render} alt={`${pair.scene} renderizada na SpaceNode`} loading="lazy" />
      </picture>
      <picture>
        <source media={PORTRAIT} srcSet={pair.basePortrait} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className={styles.heroImg}
          src={pair.base}
          alt={`Print do SketchUp que gerou o render: ${pair.scene.toLowerCase()}`}
          loading="lazy"
          style={{ clipPath: `inset(0 ${(1 - print) * 100}% 0 0)` }}
        />
      </picture>
    </>
  )
}

function CurtainLine({ print }: { print: number }) {
  return <div className={styles.heroLine} style={{ left: `${print * 100}%`, opacity: print > 0.001 && print < 0.999 ? 1 : 0 }} />
}

// Abre com o render pronto, em tela cheia: o primeiro impacto é o resultado.
function Hero() {
  return (
    <section className={styles.hero} aria-label="SpaceNode 3.0">
      <picture>
        <source media={PORTRAIT} srcSet={HERO.renderPortrait} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className={styles.heroImg} src={HERO.render} alt={`${HERO.scene} renderizada na SpaceNode, projeto da ${HERO.credit}`} fetchPriority="high" />
      </picture>
      <div className={styles.heroShade} />
      <div className={styles.heroTitle}>
        <p className={styles.heroBrand}>
          <Logo symbolSize={44} snap />
          <span className={styles.heroVersion}>3.0</span>
        </p>
        <h1>Do SketchUp<br />ao real.</h1>
        <p className={styles.heroLead}>Envie um print do seu projeto. A SpaceNode lê a cena, gera o render e confere o enquadramento.</p>
        <a href={SIGNUP} className={styles.cta} data-cta-position="hero">Testar com meu projeto <span aria-hidden="true">→</span></a>
        <p className={styles.heroFine}>
          {FREE_SIGNUP_NODES} nodes grátis, sem cartão · print do SketchUp, Revit, Archicad ou Blender
        </p>
      </div>
      <div className={styles.heroMeta}>
        <span>Render SpaceNode</span>
        <span>{HERO.scene} · {HERO.credit}</span>
      </div>
    </section>
  )
}

// A mesma imagem do hero, agora com o print que a gerou: a cortina guiada
// pelo scroll volta do render ao SketchUp e retorna ao render.
function Reveal() {
  const ref = useRef<HTMLElement>(null)
  const p = useScrollProgress(ref)
  // 0–0.1 render parado · 0.1–0.42 o print entra · 0.5–0.82 o render volta · 0.84–1 frase final
  const print = clamp((p - 0.1) / 0.32) - clamp((p - 0.5) / 0.32)
  const headOut = clamp((p - 0.04) / 0.1)
  const endIn = clamp((p - 0.84) / 0.1)

  return (
    <section ref={ref} className={styles.reveal} aria-label="Do print do SketchUp ao render">
      <div className={styles.heroStage}>
        <Curtain pair={HERO} print={print} />
        <div className={styles.heroShade} style={{ opacity: 0.45 }} />
        <CurtainLine print={print} />

        <div className={styles.revealHead} style={{ opacity: 1 - headOut, transform: `translateY(${headOut * -24}px)` }}>
          <p className={styles.eyebrow}>Antes do render</p>
          <h2>Isto era um print<br />do SketchUp.</h2>
        </div>

        <div className={styles.heroEnd} style={{ opacity: endIn, transform: `translateY(${(1 - endIn) * 24}px)` }}>
          <p>Mesma câmera. Mesma geometria.</p>
          <p className={styles.heroEndStrong}>Outra realidade.</p>
        </div>

        <div className={styles.heroMeta}>
          <span>{print > 0.5 ? 'Print do SketchUp' : 'Render SpaceNode'}</span>
          <span>{HERO.scene} · {HERO.credit}</span>
        </div>
      </div>
    </section>
  )
}

// Filme oficial "Do SketchUp ao real." (02/12/2026, versão 2, trailer de 80 s; marketing/specs/2026-12-02-filme),
// com renders de muda • arquitetura possível, ENNE e PLENTZstudio. Antes: filme da muda (lote de
// 30/11/2026), o mesmo da landing (PR #359, public/video/projetos-muda-*).
// Os renders saíram da SpaceNode; o movimento de câmera é da edição, não do
// Animar, e o texto diz isso. Nenhum render foi alterado (veto do dono).
function Film() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const pausedByUser = useRef(false)
  const heardOnce = useRef(false)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(true)
  // O poster do <video> baixa assim que a tag existe, e o filme fica logo abaixo da capa: o JPG
  // de 1920 px (348 KB) disputava banda com a imagem do hero. Agora é WebP no tamanho da tela
  // (960 px no celular, 1600 px acima) e só entra quando o filme chega perto.
  const [poster, setPoster] = useState<string>()
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return
      setPoster(window.matchMedia('(max-width: 768px)').matches ? '/video/lp3-filme-poster-960.webp' : '/video/lp3-filme-poster-1600.webp')
      io.disconnect()
    }, { rootMargin: '600px 0px' })
    io.observe(video)
    return () => io.disconnect()
  }, [])

  // Toca mudo quando entra na tela e pausa quando sai. Com movimento reduzido
  // não há autoplay: fica o poster e o botão toca.
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.muted = true
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        if (!pausedByUser.current) video.play().catch(() => {})
      } else {
        video.pause()
      }
    }, { threshold: 0.4 })
    io.observe(video)
    return () => io.disconnect()
  }, [])

  function togglePlay() {
    const video = videoRef.current
    if (!video) return
    if (video.paused) {
      pausedByUser.current = false
      video.play().catch(() => {})
    } else {
      pausedByUser.current = true
      video.pause()
    }
  }

  function toggleSound() {
    const video = videoRef.current
    if (!video) return
    const next = !video.muted
    video.muted = next
    setMuted(next)
    if (!next) {
      // Na primeira vez com som, volta ao começo: a trilha de trailer foi cortada
      // para os 80 s e fecha junto com o logo final.
      if (!heardOnce.current) {
        heardOnce.current = true
        video.currentTime = 0
      }
      pausedByUser.current = false
      video.play().catch(() => {})
    }
  }

  return (
    <section className={styles.film} aria-labelledby="lp3-film">
      <div className={styles.filmHead}>
        <p className={styles.eyebrow}>Feito na SpaceNode</p>
        <h2 id="lp3-film">
          Do print ao render.
          <span>O processo num filme de 80 segundos.</span>
        </h2>
      </div>
      <div className={styles.filmMedia}>
        <video
          ref={videoRef}
          poster={poster}
          muted
          loop
          playsInline
          preload="none"
          aria-label="Filme com renders de projetos da muda • arquitetura possível, ENNE Arquitetura e Interiores e PLENTZstudio feitos na SpaceNode"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
        >
          {/* 1080p primeiro: se o navegador ignorar `media`, o desktop não cai no 720p. */}
          <source src="/video/lp3-filme-1080.mp4" type="video/mp4" media="(min-width: 769px)" />
          <source src="/video/lp3-filme-720.mp4" type="video/mp4" />
        </video>
        <div className={styles.filmControls}>
          <button type="button" className={`${styles.filmBtn} ${styles.filmBtnIcon}`} onClick={togglePlay} aria-label={playing ? 'Pausar o filme' : 'Tocar o filme'}>
            {playing ? (
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><rect x="3" y="2" width="3" height="10" rx="1" fill="currentColor" /><rect x="8" y="2" width="3" height="10" rx="1" fill="currentColor" /></svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M4 2.2v9.6a.6.6 0 0 0 .9.5l7.6-4.8a.6.6 0 0 0 0-1L4.9 1.7a.6.6 0 0 0-.9.5Z" fill="currentColor" /></svg>
            )}
          </button>
          <button type="button" className={styles.filmBtn} onClick={toggleSound} aria-pressed={!muted}>
            <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2.5 6h2.2L8 3.2v9.6L4.7 10H2.5a.5.5 0 0 1-.5-.5v-3a.5.5 0 0 1 .5-.5Z" fill="currentColor" />
              {muted ? (
                <path d="m10.5 6 3 4m0-4-3 4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" fill="none" />
              ) : (
                <path d="M10.6 5.6a3.3 3.3 0 0 1 0 4.8M12.3 4a5.6 5.6 0 0 1 0 8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" fill="none" />
              )}
            </svg>
            {muted ? 'Ativar som' : 'Som ligado'}
          </button>
        </div>
      </div>
      <p className={styles.filmCaption}>
        <span>muda • arquitetura possível · ENNE Arquitetura e Interiores · PLENTZstudio</span>
        <small>O movimento de câmera é da edição do filme.</small>
      </p>
    </section>
  )
}

function Steps() {
  const [ref, seen] = useInView<HTMLElement>()
  return (
    <section ref={ref} className={`${styles.steps} ${seen ? styles.seen : ''}`}>
      <p className={styles.eyebrow}>Como o 3.0 pensa</p>
      <div className={styles.stepsGrid}>
        {STEPS.map((step, i) => (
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

function Companies() {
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
    <section ref={ref} className={`${styles.companies} ${seen ? styles.seen : ''}`} aria-labelledby="lp3-companies">
      <div className={styles.companiesHead}>
        <p className={styles.eyebrow}>Quem está por trás</p>
        <h2 id="lp3-companies">
          Bilhões em pesquisa de IA.
          <span>Um clique no seu SketchUp.</span>
        </h2>
      </div>

      <ul className={styles.companyList}>
        {COMPANIES.map((company, i) => (
          <li
            key={company}
            ref={el => { rows.current[i] = el }}
            className={`${styles.company} ${active === i ? styles.companyActive : ''}`}
            style={{ transitionDelay: seen && active === -1 ? `${i * 70}ms` : '0ms' }}
          >
            <span className={styles.companyName}>{company}</span>
          </li>
        ))}
      </ul>

      <p className={styles.companiesLead}>
        Você não precisa escolher entre elas. A SpaceNode testa cada modelo contra projetos reais de arquitetos e usa, em cada recurso, o que entrega melhor.
      </p>
      <p className={styles.fineprint}>
        A SpaceNode é uma empresa independente. Os nomes citados pertencem às respectivas empresas e indicam as tecnologias usadas na plataforma, sem implicar parceria ou endosso.
      </p>
    </section>
  )
}

// O lazy nativo do next/image começa a baixar com até ~2.500 px de antecedência em rede lenta:
// no celular os pares (~400 KB) chegavam junto com a capa. Cada par só monta o comparador
// quando está a 800 px da tela; até lá fica a moldura vazia na mesma proporção.
function LazyPair({ aspect, children }: { aspect: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setNear(true); io.disconnect() } }, { rootMargin: '800px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  if (near) return <>{children}</>
  return <div ref={ref} className="spn-ba" style={{ aspectRatio: aspect }} aria-hidden="true" />
}

function Gallery() {
  return (
    <section className={styles.gallery} aria-labelledby="lp3-gallery">
      <div className={styles.galleryHead}>
        <p className={styles.eyebrow}>Projetos reais</p>
        <h2 id="lp3-gallery">Arraste. Compare. Respire.</h2>
      </div>
      <div className={styles.galleryGrid}>
        {PAIR_SHOTS.map((item, i) => (
          <figure key={item.key} className={`${styles.galleryItem} ${i === 0 ? styles.galleryWide : ''}`}>
            <LazyPair aspect={i === 0 ? '21 / 9' : '16 / 9'}>
              <BeforeAfter
                base={shotBase(item.key)}
                render={shotSrc(item.key)}
                caption={item.scene}
                aspect={i === 0 ? '21 / 9' : '16 / 9'}
                // Abre mostrando quase todo o render; o print fica numa faixa à esquerda.
                start={16}
                labels={['Print original', 'Render SpaceNode']}
                sizes={i === 0 ? '100vw' : '(max-width: 800px) 100vw, 50vw'}
              />
            </LazyPair>
            <figcaption>
              <span>{item.scene}</span>
              <small>{OFFICES[item.office]}</small>
            </figcaption>
          </figure>
        ))}
      </div>
      <div className={styles.galleryCta}>
        <a href={SIGNUP} className={styles.ctaSmall} data-cta-position="gallery">Testar com meu projeto</a>
        <small>{FREE_SIGNUP_NODES} nodes grátis · sem cartão</small>
      </div>
    </section>
  )
}

// Galeria logo depois dos comparadores, no espírito do AlphaRender: os renders escolhidos correm em
// três faixas, em sentidos alternados. Passar o mouse pausa a faixa; um clique abre em tela
// cheia. Com movimento reduzido as faixas ficam paradas e rolam na mão.
const SHOWCASE_ROWS = [0, 1, 2].map(r => SHOTS.map((s, i) => ({ s, i })).filter(x => x.i % 3 === r))

function Showcase() {
  const [open, setOpen] = useState(-1)
  // As faixas se movem, e o lazy do navegador deixava imagens em branco entrando pela lateral:
  // a galeria só baixa as imagens quando a seção chega perto da tela, e aí baixa todas.
  const section = useRef<HTMLElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = section.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setNear(true); io.disconnect() } }, { rootMargin: '1600px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  const dialog = useRef<HTMLDialogElement>(null)
  const current = open >= 0 ? SHOTS[open] : null
  const step = (d: number) => setOpen(i => (i + d + SHOTS.length) % SHOTS.length)

  useEffect(() => {
    const d = dialog.current
    if (!d) return
    if (open >= 0 && !d.open) d.showModal()
    if (open < 0 && d.open) d.close()
  }, [open])

  useEffect(() => {
    if (open < 0) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') setOpen(i => (i + 1) % SHOTS.length)
      if (e.key === 'ArrowLeft') setOpen(i => (i - 1 + SHOTS.length) % SHOTS.length)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <section ref={section} className={styles.showcase} aria-labelledby="lp3-showcase">
      <div className={styles.showcaseHead}>
        <p className={styles.eyebrow}>Galeria</p>
        <h2 id="lp3-showcase">
          {SHOTS.length} renders.
          <span>Projetos reais, de escritórios que usam a SpaceNode.</span>
        </h2>
        <p className={styles.showcaseOffices}>
          {(Object.keys(OFFICES) as Office[]).filter(o => SHOTS.some(s => s.office === o)).map(o => OFFICES[o]).join(' · ')}
        </p>
      </div>

      <div className={styles.marquee}>
        {SHOWCASE_ROWS.map((row, r) => (
          <div key={r} className={`${styles.marqueeRow} ${r % 2 ? styles.marqueeReverse : ''}`}>
            {/* A faixa vai duas vezes: a animação corre metade da largura e recomeça sem emenda. */}
            <ul className={styles.marqueeTrack} style={{ animationDuration: `${row.length * 7}s` }}>
              {[0, 1].map(copy => row.map(({ s, i }) => (
                <li key={`${copy}-${s.key}`} aria-hidden={copy === 1 || undefined}>
                  <button
                    type="button"
                    className={styles.showcaseItem}
                    onClick={() => setOpen(i)}
                    tabIndex={copy === 1 ? -1 : undefined}
                    aria-label={`Ver ${s.scene} em tela cheia`}
                    style={{ aspectRatio: `${s.w} / ${s.h}` }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {near && <img src={`/lp3/galeria/m/${s.key}-480.webp`} srcSet={shotSrcSet(s.key)} sizes="(max-width: 768px) 240px, 600px" alt={copy === 1 ? '' : `${s.scene}, projeto de ${OFFICES[s.office]}, renderizado na SpaceNode`} width={s.w} height={s.h} decoding="async" />}
                    <span className={styles.showcaseCaption}>
                      <strong>{s.scene}</strong>
                      <small>{OFFICES[s.office]}</small>
                    </span>
                  </button>
                </li>
              )))}
            </ul>
          </div>
        ))}
      </div>

      <dialog ref={dialog} className={styles.lightbox} onClose={() => setOpen(-1)} onClick={e => { if (e.target === e.currentTarget) setOpen(-1) }}>
        {current && (
          <figure>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={shotSrc(current.key)} alt={`${current.scene}, projeto de ${OFFICES[current.office]}`} width={current.w} height={current.h} />
            <figcaption>
              <span><strong>{current.scene}</strong> · {OFFICES[current.office]}</span>
              <span className={styles.lightboxNav}>
                <button type="button" onClick={() => step(-1)} aria-label="Anterior">←</button>
                <small>{open + 1} / {SHOTS.length}</small>
                <button type="button" onClick={() => step(1)} aria-label="Próxima">→</button>
                <button type="button" onClick={() => setOpen(-1)} aria-label="Fechar">Fechar</button>
              </span>
            </figcaption>
          </figure>
        )}
      </dialog>
    </section>
  )
}

function Facts() {
  const [ref, seen] = useInView<HTMLElement>()
  return (
    <section ref={ref} className={`${styles.facts} ${seen ? styles.seen : ''}`} aria-label="A SpaceNode em números">
      {FACTS.map((fact, i) => (
        <div key={fact.label} className={styles.fact} style={{ transitionDelay: `${i * 90}ms` }}>
          <strong>{fact.value}</strong>
          <span>{fact.label}</span>
        </div>
      ))}
    </section>
  )
}

function SketchUp() {
  const [ref, seen] = useInView<HTMLElement>()
  return (
    <section ref={ref} className={`${styles.sketchup} ${seen ? styles.seen : ''}`} aria-labelledby="lp3-sketchup">
      <p className={styles.eyebrow}>Plugin oficial</p>
      <h2 id="lp3-sketchup">Sem sair<br />do SketchUp.</h2>
      <ol className={styles.sketchupSteps}>
        {['Abra o seu modelo e enquadre a vista.', 'Clique em Renderizar na barra da SpaceNode.', 'O render volta na mesma janela.'].map((text, i) => (
          <li key={text} className={styles.step} style={{ transitionDelay: `${i * 120}ms` }}>
            <span className={styles.stepN}>0{i + 1}</span>
            <p>{text}</p>
          </li>
        ))}
      </ol>
      <a href="/sketchup" className={styles.linkCta}>Conhecer o plugin <span aria-hidden="true">→</span></a>
    </section>
  )
}

// O anual é o destaque: abre selecionado e o preço mensal aparece riscado ao
// lado. Sem a flag de cobrança anual, a seção volta a ser só mensal.
function Plans() {
  const [billing, setBilling] = useState<BillingCycle>(ANNUAL_BILLING_ENABLED ? 'annual' : 'monthly')
  const annual = billing === 'annual'
  return (
    <section className={styles.plans} aria-labelledby="lp3-plans" data-hide-sticky data-cta-position="plans">
      <p className={styles.eyebrow}>Planos</p>
      <h2 id="lp3-plans">
        {ANNUAL_BILLING_ENABLED
          ? <>Escolha o plano<span>para o seu volume de projetos.</span></>
          : <>Comece grátis.<span>Assine quando fizer sentido.</span></>}
      </h2>
      {ANNUAL_BILLING_ENABLED && (
        <div className={styles.billing} role="radiogroup" aria-label="Forma de cobrança">
          <button type="button" role="radio" aria-checked={annual} onClick={() => setBilling('annual')}>
            Anual <em>−{ANNUAL_DISCOUNT_PERCENT}%</em>
          </button>
          <button type="button" role="radio" aria-checked={!annual} onClick={() => setBilling('monthly')}>
            Mensal
          </button>
        </div>
      )}
      <ul className={styles.planList}>
        {SELLABLE_PLANS.map(plan => (
          <li key={plan.id} className={`${styles.plan} ${plan.recommended ? styles.planRec : ''}`}>
            <div className={styles.planName}>
              <strong>{plan.name}</strong>
              {plan.recommended && <em>Mais escolhido</em>}
              <span>{plan.description}</span>
            </div>
            <div className={styles.planNodes}>
              {plan.nodes.toLocaleString('pt-BR')} <small>nodes/mês</small>
              {plan.id === 'motion'
                ? <span>≈ {videosFor(plan.nodes)} vídeos no Polaris 3.0</span>
                : <span>≈ {rendersFor(plan.nodes)} renders no Rigel 3.0</span>}
            </div>
            <div className={styles.planPrice}>
              {annual && <s>{brl(plan.monthlyPrice)}</s>}
              {brl(annual ? plan.annualMonthlyPrice : plan.monthlyPrice)} <small>/mês</small>
              {annual && <span>{brl(plan.annualTotal)} cobrados uma vez por ano</span>}
            </div>
            <a href={planSignupPath(plan.id, billing)} className={plan.recommended ? styles.ctaSmall : styles.ctaGhost}>Assinar</a>
          </li>
        ))}
      </ul>
      <p className={styles.fineprint}>
        Estimativa com o Rigel 3.0: {RIGEL_NODES} nodes por render em 2K.{HAS_MOTION && <> No Motion, em vídeos de 5 s no Polaris 3.0: {POLARIS_5S_NODES} nodes cada.</>} Outros motores e recursos (editar, ampliar, animar) consomem quantidades diferentes. Os {FREE_SIGNUP_NODES} nodes grátis dão ≈ {rendersFor(FREE_SIGNUP_NODES)} renders.
      </p>
      <p className={styles.fineprint}>{NODES_ROLLOVER_COPY_LANDING}</p>
    </section>
  )
}

function Faq({ quasar35 }: { quasar35: boolean }) {
  return (
    <section className={styles.faq} aria-labelledby="lp3-faq">
      <h2 id="lp3-faq">Perguntas.</h2>
      <div>
        {faqsFor(quasar35).map(item => (
          <details key={item.q} className={styles.faqItem}>
            <summary>{item.q}<span aria-hidden="true" /></summary>
            <p>{item.a}</p>
          </details>
        ))}
      </div>
    </section>
  )
}

// Fecho (dono, 04/12/2026): a casa ao pôr do sol faz o mesmo percurso da seção Reveal,
// render → print → render, e termina na ação da capa. Render do dono no Renderizar 3.0
// (2048×818), ampliado 2× no Ampliar 3.0 e reduzido a 2560 px; o print é o que gerou o
// render, levado ao mesmo tamanho. Recortes em retrato centrados em 52% da largura
// (a quina dos vidros e o jantar). Antes era a fachada da ENNE parada, que segue na galeria.
const CLOSE = {
  render: '/lp3/casa-por-do-sol.webp',
  renderPortrait: '/lp3/casa-por-do-sol-retrato.webp',
  base: '/lp3/casa-por-do-sol-base.webp',
  basePortrait: '/lp3/casa-por-do-sol-base-retrato.webp',
  scene: 'Casa ao pôr do sol',
} satisfies CurtainPair

function Close() {
  const ref = useRef<HTMLElement>(null)
  const p = useScrollProgress(ref)
  // 0–0.1 render parado · 0.1–0.4 o print entra · 0.46–0.76 o render volta · 0.8–0.92 a ação
  const print = clamp((p - 0.1) / 0.3) - clamp((p - 0.46) / 0.3)
  const headOut = clamp((p - 0.04) / 0.1)
  const endIn = clamp((p - 0.8) / 0.12)

  return (
    <section ref={ref} className={styles.close} aria-labelledby="lp3-close">
      <div className={styles.heroStage}>
        <Curtain pair={CLOSE} print={print} />
        <div className={styles.heroShade} style={{ opacity: 0.45 }} />
        <div className={styles.closeShade} style={{ opacity: endIn }} />
        <CurtainLine print={print} />

        <div className={styles.revealHead} style={{ opacity: 1 - headOut, transform: `translateY(${headOut * -24}px)` }}>
          <p className={styles.eyebrow}>Antes do render</p>
          <h2>Esta casa também<br />era um print.</h2>
        </div>

        {/* Invisível (e fora do Tab) até a cortina terminar: o botão só existe quando aparece. */}
        <div
          className={styles.closeEnd}
          style={{ opacity: endIn, transform: `translateY(${(1 - endIn) * 24}px)`, visibility: endIn > 0.01 ? 'visible' : 'hidden' }}
        >
          <h2 id="lp3-close">Renderize<br />o próximo.</h2>
          <a href={SIGNUP} className={styles.cta} data-cta-position="close">Testar com meu projeto <span aria-hidden="true">→</span></a>
          <small>{FREE_SIGNUP_NODES} nodes grátis · sem cartão</small>
        </div>

        <div className={styles.heroMeta}>
          <span>{print > 0.5 ? 'Print do SketchUp' : 'Render SpaceNode'}</span>
          <span>{CLOSE.scene}</span>
        </div>
      </div>
      {/* O botão fixo do celular some quando a ação do fecho aparece, não durante a cortina. */}
      <div className={styles.closeSentinel} data-hide-sticky aria-hidden="true" />
    </section>
  )
}

// CTA fixo do celular no idioma da página: pílula branca flutuando, sem a barra de vidro
// da landing principal. Aparece depois da abertura e sobe acima do aviso de consentimento
// (--sn-consent-h, publicado por components/analytics/ConsentBanner.tsx).
function StickyCta() {
  const [scrolled, setScrolled] = useState(false)
  const [covered, setCovered] = useState(false)
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > window.innerHeight * 0.9)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    // Planos e fecho já têm botões próprios: ali o botão fixo seria o terceiro na tela.
    const inView = new Set<Element>()
    const io = new IntersectionObserver(entries => {
      for (const e of entries) {
        if (e.isIntersecting) inView.add(e.target)
        else inView.delete(e.target)
      }
      setCovered(inView.size > 0)
    })
    document.querySelectorAll('[data-hide-sticky]').forEach(el => io.observe(el))
    return () => {
      window.removeEventListener('scroll', onScroll)
      io.disconnect()
    }
  }, [])
  const visible = scrolled && !covered
  return (
    <div className={styles.stickyCta} data-cta-position="sticky" data-visible={visible} aria-hidden={!visible}>
      <a href={SIGNUP} tabIndex={visible ? undefined : -1}>Começar grátis</a>
    </div>
  )
}

// Visita pelo coletor first-party e clique em todo link de cadastro, com a posição do
// botão lida do data-cta-position mais próximo. Os botões de plano mandam junto o plano
// e o ciclo. Histórico dos nomes: a landing anterior da página inicial era
// 'home-presentation-v1'; esta, enquanto vivia em /3, 'spacenode-3-launch'; como página
// inicial (desde 07/12/2026), 'home-3'.
const LP_SLUG = 'home-3'

function trackSignupClick(event: React.MouseEvent) {
  const target = event.target
  if (!(target instanceof Element)) return
  const link = target.closest<HTMLAnchorElement>('a[href]')
  if (!link) return
  const destination = new URL(link.href)
  if (destination.origin !== window.location.origin || destination.pathname !== '/login' || destination.searchParams.get('mode') !== 'signup') return
  track('cta_clicked', {
    lp: LP_SLUG,
    cta: link.closest('[data-cta-position]')?.getAttribute('data-cta-position') ?? 'navigation',
    ...(destination.searchParams.get('plan') ? { plan: destination.searchParams.get('plan'), billing: destination.searchParams.get('billing') } : {}),
  })
}

export function Lp3({ quasar35 = false }: { quasar35?: boolean }) {
  return (
    <main className={styles.page} onClick={trackSignupClick}>
      <ForceDarkScope />
      <LpViewPing slug={LP_SLUG} />
      <header className={styles.nav}>
        <a href="/" aria-label="SpaceNode, página inicial" className={styles.navLogo}><Logo symbolSize={34} snap /></a>
        <nav className={styles.navLinks}>
          <a href="/login">Entrar</a>
          <a href={SIGNUP} className={styles.navCta}>Começar grátis</a>
        </nav>
      </header>
      <Hero />
      <Film />
      <Steps />
      <Reveal />
      <Facts />
      <Gallery />
      <Showcase />
      <Companies />
      <SketchUp />
      <Plans />
      <Faq quasar35={quasar35} />
      <Close />
      <StickyCta />
      <footer className={styles.footer}>
        <span>© 2026 SpaceNode</span>
        <span><a href="/termos">Termos</a> · <a href="/privacidade">Privacidade</a></span>
      </footer>
    </main>
  )
}
