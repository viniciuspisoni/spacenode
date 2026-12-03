'use client'

import { useEffect, useRef, useState, type RefObject } from 'react'
import ForceDarkScope from '@/lib/theme/ForceDarkScope'
import { Logo } from '@/components/brand'
import { BeforeAfter } from '@/components/landing/BeforeAfter'
import { ANNUAL_BILLING_ENABLED, ANNUAL_DISCOUNT_PERCENT, FREE_SIGNUP_NODES, SELLABLE_PLANS, type BillingCycle } from '@/lib/plans'
import { planSignupPath } from '@/lib/analytics/attribution'
import { NODES_ROLLOVER_COPY_LANDING } from '@/lib/billing/nodes'
import styles from './Lp3.module.css'
import { OFFICES, PAIRS, SHOTS, shotBase, shotSrc, shotSrcSet, type Office, type Shot } from './galeria'

const SIGNUP = '/login?mode=signup&next=%2Fapp%2Fgenerate'

// "~30 s": mediana real de duration_ms dos renders concluídos nos 30 dias até
// 30/11/2026 foi 34 s. Rever se o motor do 3.0 mudar o tempo.
const FACTS = [
  { value: '~30 s', label: 'do print ao render' },
  { value: '4K', label: 'pronto para prancha e impressão' },
  { value: '0', label: 'GPU, instalação ou comando de IA' },
  { value: String(FREE_SIGNUP_NODES), label: 'nodes grátis para testar, sem cartão' },
] as const

const FAQS = [
  {
    q: 'O render vai mudar o meu projeto?',
    a: 'A 3.0 lê o print antes de gerar e confere câmera e exposição contra o original. Ainda assim, a IA pode alterar detalhes: compare com o print antes de levar ao cliente, como nos exemplos desta página.',
  },
  {
    q: 'Preciso escolher qual IA usar?',
    a: 'Não. Você escolhe o que quer fazer; a SpaceNode escolhe, em cada recurso, a tecnologia que entregou melhor nos nossos testes com projetos reais.',
  },
  {
    q: 'Funciona com o que eu já uso?',
    a: 'Sim. Qualquer print serve de base: SketchUp, Revit, ArchiCAD, Blender ou outro modelador. Roda no navegador, sem instalar nada. Para SketchUp há também o plugin oficial.',
  },
  {
    q: 'Posso testar sem cartão?',
    a: `Sim. O cadastro dá ${FREE_SIGNUP_NODES} nodes grátis, sem cartão, e o teste não vira assinatura sozinho. Para continuar, você escolhe um plano e confirma a compra.`,
  },
  {
    q: 'As imagens são minhas?',
    a: 'São. Use em apresentações, portfólio, redes sociais e impressão, em até 4K.',
  },
] as const

const brl = (value: number) => `R$ ${value.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}`

// Empresas cujas tecnologias rodam dentro da SpaceNode. Só nomes em texto,
// sem logo: evita guia de marca de cada uma e mantém a página tipográfica.
// `v3: true` = entra com o 3.0. O dono decidiu em 30/11/2026 manter Anthropic
// e Microsoft na lista; a página só vai ao ar junto com o 3.0, quando as duas
// já rodam no Renderizar.
const COMPANIES = [
  { name: 'Google', models: 'Gemini · Nano Banana · Veo', role: 'Lê a cena, gera imagens e dá movimento aos ambientes.' },
  { name: 'OpenAI', models: 'GPT Image', role: 'Gera visualizações novas a partir do seu projeto.' },
  { name: 'Anthropic', models: 'Claude', role: 'Lê o print antes do render: paredes, materiais, luz.', v3: true },
  { name: 'Microsoft', models: 'MAI-Image', role: 'O motor de render fotorrealista do 3.0.', v3: true },
  { name: 'ByteDance', models: 'Seedream · Seedance', role: 'Cria e edita imagens fiéis ao desenho e as transforma em vídeo.' },
  { name: 'Kling AI', models: 'Kling', role: 'Transforma uma imagem do projeto em vídeo.' },
  { name: 'Topaz Labs', models: 'Topaz', role: 'Amplia e recupera detalhes até a impressão.' },
] as const

const STEPS = [
  { n: '01', title: 'Lê.', text: 'Antes do primeiro pixel, a IA descreve o seu print: cada superfície, cada material, cada luminária, de onde vem a luz.' },
  { n: '02', title: 'Gera.', text: 'O render sai a partir dessa leitura, travado na sua câmera e na sua geometria. Nada de parede inventada.' },
  { n: '03', title: 'Confere.', text: 'Enquadramento e exposição são checados contra o original. O que fugiu do projeto não chega até você.' },
] as const

const PAIR_SHOTS = PAIRS.map(key => SHOTS.find(s => s.key === key)).filter((s): s is Shot => !!s)

const MANIFESTO = 'Antes de desenhar, a SpaceNode 3.0 entende o que você projetou. Cada parede, cada material, cada fonte de luz. Depois disso, o render é só consequência.'

/** Progresso 0→1 de um bloco alto enquanto ele atravessa a viewport. */
function useScrollProgress(ref: RefObject<HTMLElement | null>, mode: 'sticky' | 'pass' = 'sticky') {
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
      setProgress(Math.min(1, Math.max(0, p)))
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
function useInView<T extends HTMLElement>() {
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

const clamp = (v: number) => Math.min(1, Math.max(0, v))

// A imagem inicial da página, escolhida pelo dono em 01/12/2026: render da
// ENNE Arquitetura e Interiores (Natália Maggi). O print que a gerou aparece
// mais abaixo, na cortina da seção Reveal.
const HERO = {
  render: '/lp3/cozinha-jantar.webp',
  base: '/lp3/cozinha-jantar-base.webp',
  scene: 'Cozinha com jantar',
  credit: 'ENNE Arquitetura e Interiores',
}

// Abre com o render pronto, em tela cheia: o primeiro impacto é o resultado.
// Lente do hero: onde o mouse (ou o dedo pressionado) passa, o render vira o print
// do SketchUp que o gerou. Posição e raio seguem o alvo com suavização, direto no
// estilo (sem re-render do React).
function useHeroLens(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const cur = { x: 0, y: 0, r: 0 }
    const tgt = { x: 0, y: 0, r: 0 }
    let raf = 0
    let placed = false

    const radius = () => Math.max(110, Math.min(220, el.clientWidth * 0.14))
    const paint = () => {
      el.style.setProperty('--lx', `${cur.x}px`)
      el.style.setProperty('--ly', `${cur.y}px`)
      el.style.setProperty('--lr', `${cur.r}px`)
    }
    // Suavização por tempo (não por quadro): o mesmo ritmo a 30, 60 ou 120 Hz.
    let last = 0
    const tick = (now: number) => {
      const dt = last ? Math.min(now - last, 100) : 16
      last = now
      const k = reduce ? 1 : 1 - Math.exp(-dt / 70)
      const kr = reduce ? 1 : 1 - Math.exp(-dt / 110)
      cur.x += (tgt.x - cur.x) * k
      cur.y += (tgt.y - cur.y) * k
      cur.r += (tgt.r - cur.r) * kr
      paint()
      const done = Math.abs(tgt.x - cur.x) < 0.3 && Math.abs(tgt.y - cur.y) < 0.3 && Math.abs(tgt.r - cur.r) < 0.3
      if (done) { raf = 0; last = 0 } else raf = requestAnimationFrame(tick)
    }
    const run = () => { if (!raf) raf = requestAnimationFrame(tick) }
    const at = (e: PointerEvent) => {
      const b = el.getBoundingClientRect()
      tgt.x = e.clientX - b.left
      tgt.y = e.clientY - b.top
      // A lente nasce onde o ponteiro entrou, em vez de deslizar desde o canto.
      if (!placed) { cur.x = tgt.x; cur.y = tgt.y; placed = true }
    }
    const show = (e: PointerEvent) => { at(e); tgt.r = radius(); el.dataset.lens = 'on'; run() }
    const hide = () => { tgt.r = 0; placed = cur.r > 1; delete el.dataset.lens; run() }
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' && !el.dataset.lens) return
      if (e.pointerType === 'mouse' && !el.dataset.lens) { show(e); return }
      at(e); run()
    }
    const down = (e: PointerEvent) => { if (e.pointerType !== 'mouse') show(e) }
    const up = (e: PointerEvent) => { if (e.pointerType !== 'mouse') hide() }

    el.addEventListener('pointermove', move)
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', hide)
    el.addEventListener('pointerleave', hide)
    return () => {
      cancelAnimationFrame(raf)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', hide)
      el.removeEventListener('pointerleave', hide)
    }
  }, [ref])
}

function Hero() {
  const ref = useRef<HTMLElement>(null)
  useHeroLens(ref)
  return (
    <section ref={ref} className={styles.hero} aria-label="SpaceNode 3.0">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className={styles.heroImg} src={HERO.render} alt={`${HERO.scene} renderizada na SpaceNode, projeto da ${HERO.credit}`} fetchPriority="high" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className={`${styles.heroImg} ${styles.heroLensImg}`} src={HERO.base} alt="" aria-hidden="true" fetchPriority="low" decoding="async" />
      <div className={styles.heroLensRing} aria-hidden="true"><span>Print do SketchUp</span></div>
      <div className={styles.heroShade} />
      <div className={styles.heroTitle}>
        <p className={styles.heroBrand}>
          <Logo symbolSize={44} />
          <span className={styles.heroVersion}>3.0</span>
        </p>
        <h1>Do SketchUp<br />ao real.</h1>
        <p className={styles.heroScroll}>Role para ver <span aria-hidden="true">↓</span></p>
      </div>
      <div className={styles.heroMeta}>
        <span>
          <span className={styles.heroHintHover}>Passe o mouse para ver o print do SketchUp</span>
          <span className={styles.heroHintTouch}>Toque e segure para ver o print do SketchUp</span>
        </span>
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
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className={styles.heroImg} src={HERO.render} alt={`${HERO.scene} renderizada na SpaceNode`} loading="lazy" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className={styles.heroImg}
          src={HERO.base}
          alt={`Print do SketchUp que gerou o render: ${HERO.scene.toLowerCase()}`}
          loading="lazy"
          style={{ clipPath: `inset(0 ${(1 - print) * 100}% 0 0)` }}
        />
        <div className={styles.heroShade} style={{ opacity: 0.45 }} />
        <div className={styles.heroLine} style={{ left: `${print * 100}%`, opacity: print > 0.001 && print < 0.999 ? 1 : 0 }} />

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
          80 segundos.
          <span>Do print ao render.</span>
        </h2>
      </div>
      <div className={styles.filmMedia}>
        <video
          ref={videoRef}
          poster="/video/lp3-filme-poster.jpg"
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
            key={company.name}
            ref={el => { rows.current[i] = el }}
            className={`${styles.company} ${active === i ? styles.companyActive : ''}`}
            style={{ transitionDelay: seen && active === -1 ? `${i * 70}ms` : '0ms' }}
          >
            <span className={styles.companyName}>{company.name}</span>
            <span className={styles.companyInfo}>
              <strong>{company.models}</strong>
              <span>{company.role}</span>
            </span>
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
            <BeforeAfter
              base={shotBase(item.key)}
              render={shotSrc(item.key)}
              caption={item.scene}
              aspect={i === 0 ? '21 / 9' : '16 / 9'}
              // Abre mostrando quase todo o render; o print fica numa faixa à esquerda.
              start={16}
              sizes={i === 0 ? '100vw' : '(max-width: 800px) 100vw, 50vw'}
            />
            <figcaption>
              <span>{item.scene}</span>
              <small>{OFFICES[item.office]}</small>
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  )
}

// Galeria no fim da página, no espírito do AlphaRender: os renders escolhidos correm em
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
    <section className={styles.plans} aria-labelledby="lp3-plans">
      <p className={styles.eyebrow}>Planos</p>
      <h2 id="lp3-plans">
        {ANNUAL_BILLING_ENABLED
          ? <>Assine no anual.<span>Pague {ANNUAL_DISCOUNT_PERCENT}% menos o ano inteiro.</span></>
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
            <div className={styles.planNodes}>{plan.nodes.toLocaleString('pt-BR')} <small>nodes/mês</small></div>
            <div className={styles.planPrice}>
              {annual && <s>{brl(plan.monthlyPrice)}</s>}
              {brl(annual ? plan.annualMonthlyPrice : plan.monthlyPrice)} <small>/mês</small>
              {annual && <span>{brl(plan.annualTotal)} cobrados uma vez por ano</span>}
            </div>
            <a href={planSignupPath(plan.id, billing)} className={plan.recommended ? styles.ctaSmall : styles.ctaGhost}>Assinar</a>
          </li>
        ))}
      </ul>
      <p className={styles.fineprint}>{NODES_ROLLOVER_COPY_LANDING}</p>
    </section>
  )
}

function Faq() {
  return (
    <section className={styles.faq} aria-labelledby="lp3-faq">
      <h2 id="lp3-faq">Perguntas.</h2>
      <div>
        {FAQS.map(item => (
          <details key={item.q} className={styles.faqItem}>
            <summary>{item.q}<span aria-hidden="true" /></summary>
            <p>{item.a}</p>
          </details>
        ))}
      </div>
    </section>
  )
}

function Close() {
  return (
    <section className={styles.close}>
      <h2>Renderize<br />o próximo.</h2>
      <a href={SIGNUP} className={styles.cta}>Começar grátis <span aria-hidden="true">→</span></a>
      <small>80 nodes grátis · sem cartão</small>
    </section>
  )
}

// CTA fixo do celular no idioma da página: pílula branca flutuando, sem a barra de vidro
// da landing principal. Aparece depois da abertura e sobe acima do aviso de consentimento
// (--sn-consent-h, publicado por components/analytics/ConsentBanner.tsx).
function StickyCta() {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > window.innerHeight * 0.9)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  return (
    <div className={styles.stickyCta} data-cta-position="sticky" data-visible={visible} aria-hidden={!visible}>
      <a href={SIGNUP} tabIndex={visible ? undefined : -1}>Começar grátis</a>
    </div>
  )
}

export function Lp3() {
  return (
    <main className={styles.page}>
      <ForceDarkScope />
      <header className={styles.nav}>
        <a href="/" aria-label="SpaceNode, página inicial" className={styles.navLogo}><Logo symbolSize={34} /></a>
        <nav className={styles.navLinks}>
          <a href="/login">Entrar</a>
          <a href={SIGNUP} className={styles.navCta}>Começar grátis</a>
        </nav>
      </header>
      <Hero />
      <Manifesto />
      <Film />
      <Steps />
      <Reveal />
      <Facts />
      <Gallery />
      <Companies />
      <SketchUp />
      <Plans />
      <Showcase />
      <Faq />
      <Close />
      <StickyCta />
      <footer className={styles.footer}>
        <span>© 2026 SpaceNode</span>
        <span><a href="/termos">Termos</a> · <a href="/privacidade">Privacidade</a></span>
      </footer>
    </main>
  )
}
