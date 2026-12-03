'use client'

import { useEffect, useRef, useState } from 'react'

// Filme de 41 s com renders de oito projetos da muda • arquitetura possível (lote de 30/11/2026),
// montado em marketing/output/2026-11-30-runway-corte2-16x9. Os renders saíram da
// SpaceNode; o movimento de câmera é da edição do filme, não do Animar. Por isso o texto
// fala dos renders e não do movimento (regra de nunca fingir saída do produto).
// Nenhum render foi alterado: o dono vetou mostrar edição de projeto de cliente.
export function ProjectsFilm() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const pausedByUser = useRef(false)
  const heardOnce = useRef(false)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(true)

  // Toca mudo quando o filme entra na tela e pausa quando sai. Com movimento reduzido
  // não há autoplay: o poster fica e o botão toca.
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.muted = true
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        if (!pausedByUser.current) video.play().catch(() => {})
      } else {
        video.pause()
      }
    }, { threshold: 0.4 })
    observer.observe(video)
    return () => observer.disconnect()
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
      // Na primeira vez que alguém liga o som, o filme volta ao começo: a trilha foi
      // composta para os 41 s inteiros e termina junto com a cartela final.
      if (!heardOnce.current) {
        heardOnce.current = true
        video.currentTime = 0
      }
      pausedByUser.current = false
      video.play().catch(() => {})
    }
  }

  return (
    <section id="filme" className="spn-film" aria-labelledby="spn-film-title">
      <div className="spn-film-head">
        <h2 id="spn-film-title" className="spn-film-title">oito projetos, um escritório.</h2>
        <p className="spn-film-sub">Renders da muda • arquitetura possível, feitos na SpaceNode.</p>
      </div>

      <div className="spn-film-frame spn-glass">
        <div className="spn-film-media">
          <video
            ref={videoRef}
            poster="/video/projetos-muda-poster.jpg"
            muted
            loop
            playsInline
            preload="none"
            aria-label="Filme com renders de oito projetos da muda • arquitetura possível feitos na SpaceNode"
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
          >
            {/* 1080p primeiro: se o navegador ignorar `media`, o desktop não cai no 720p. */}
            <source src="/video/projetos-muda-1080.mp4" type="video/mp4" media="(min-width: 769px)" />
            <source src="/video/projetos-muda-720.mp4" type="video/mp4" />
          </video>

          <div className="spn-film-controls">
            <button type="button" className="spn-film-btn spn-film-btn--icon" onClick={togglePlay} aria-label={playing ? 'Pausar o filme' : 'Tocar o filme'}>
              {playing ? (
                <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><rect x="3" y="2" width="3" height="10" rx="1" fill="currentColor" /><rect x="8" y="2" width="3" height="10" rx="1" fill="currentColor" /></svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M4 2.2v9.6a.6.6 0 0 0 .9.5l7.6-4.8a.6.6 0 0 0 0-1L4.9 1.7a.6.6 0 0 0-.9.5Z" fill="currentColor" /></svg>
              )}
            </button>
            <button type="button" className="spn-film-btn" onClick={toggleSound} aria-pressed={!muted}>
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
      </div>

      <style jsx>{`
        .spn-film {
          position: relative;
          z-index: 1;
          max-width: 1080px;
          margin: 0 auto;
          padding: 0 24px 56px;
          scroll-margin-top: 100px;
        }
        .spn-film-head { text-align: center; margin-bottom: 24px; }
        .spn-film-title {
          font-size: clamp(32px, 3.6vw, 48px);
          font-weight: 500;
          letter-spacing: -0.025em;
          line-height: 1.2;
          margin: 0 0 8px;
          color: var(--color-text-primary);
          text-wrap: balance;
        }
        .spn-film-sub {
          font-size: 16px;
          line-height: 1.6;
          color: var(--color-text-tertiary);
          margin: 0 auto;
          max-width: 520px;
        }
        .spn-film-frame {
          padding: 7px;
          border-radius: calc(var(--r-inner) + 7px);
        }
        .spn-film-media {
          position: relative;
          aspect-ratio: 16 / 9;
          border-radius: var(--r-inner);
          overflow: hidden;
          background: #000;
        }
        .spn-film-media video {
          display: block;
          width: 100%;
          height: 100%;
          object-fit: cover;
        }
        .spn-film-controls {
          position: absolute;
          right: 12px;
          bottom: 12px;
          display: flex;
          gap: 8px;
        }
        .spn-film-btn {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          min-height: 36px;
          padding: 0 14px;
          border-radius: 999px;
          border: 1px solid rgba(255, 255, 255, 0.18);
          background: rgba(12, 12, 12, 0.55);
          -webkit-backdrop-filter: blur(12px);
          backdrop-filter: blur(12px);
          color: #fff;
          font: inherit;
          font-size: 13px;
          cursor: pointer;
        }
        .spn-film-btn--icon { width: 36px; padding: 0; justify-content: center; }
        .spn-film-btn:hover { background: rgba(12, 12, 12, 0.72); }
        .spn-film-btn:focus-visible { outline: 1.5px solid var(--color-border-focus); outline-offset: 3px; }

        @media (max-width: 768px) {
          .spn-film { padding: 0 16px 40px; }
          .spn-film-frame { padding: 5px; border-radius: calc(var(--r-inner) + 5px); }
          .spn-film-controls { right: 8px; bottom: 8px; gap: 6px; }
          .spn-film-btn { min-height: 32px; padding: 0 12px; font-size: 12px; }
          .spn-film-btn--icon { width: 32px; padding: 0; }
        }
      `}</style>
    </section>
  )
}
