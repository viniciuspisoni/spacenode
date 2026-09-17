'use client'

import { Suspense, useState, useEffect, useMemo, useRef } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { useTheme } from '@/lib/theme/ThemeProvider'
import { Brandmark } from '@/components/brand'
import { internalNextPath } from '@/lib/auth/safe-next-path'
import InstallLink from '@/components/pwa/InstallLink'
import { LOGIN_NEXT_COOKIE, LOGIN_NEXT_MAX_AGE } from '@/lib/auth/login-next-cookie'
import { weakPasswordMessage } from '@/lib/auth/password-errors'
import { CAPTCHA_FAILED_MESSAGE, isCaptchaError } from '@/lib/auth/turnstile'
import { TurnstileWidget, type TurnstileHandle } from '@/components/auth/TurnstileWidget'
import {
  ANON_COOKIE,
  intentFromSearchParams,
  intentResumePath,
  readBrowserCookie,
  readIntentCookie,
  writeIntentCookie,
} from '@/lib/analytics/attribution'
import { withSignupFlag } from '@/lib/analytics/auth-intent'
import { signupAttributionMetadata } from '@/lib/analytics/signup-attribution'
import { ATTRIBUTION_COOKIE, parseAttributionCookie } from '@/lib/marketing/ads/naming'
import { REFERRAL_COOKIE, referralId } from '@/lib/referrals'

type Mode = 'login' | 'signup'

// ── Login com Google via GIS (botão oficial + signInWithIdToken) ───────────────
// O botão do Google Identity Services roda inteiro entre spacenode.app e
// accounts.google.com (ux_mode: 'redirect' → POST em /auth/google), sem expor o
// domínio *.supabase.co na tela de consentimento. Sem NEXT_PUBLIC_GOOGLE_CLIENT_ID
// (ou se o script do Google falhar), cai no fluxo antigo via signInWithOAuth.

const GSI_SRC = 'https://accounts.google.com/gsi/client'

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (config: Record<string, unknown>) => void
          renderButton: (el: HTMLElement, options: Record<string, unknown>) => void
        }
      }
    }
  }
}

// Singleton do carregamento: uma única Promise compartilhada por todas as
// execuções (StrictMode/re-runs). No erro, remove a tag e reseta a Promise —
// nunca sobra uma tag "morta" cujos eventos já dispararam pendurando await.
let gsiScriptPromise: Promise<void> | null = null

function loadGsiScript(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve()
  if (!gsiScriptPromise) {
    gsiScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = GSI_SRC
      script.async = true
      script.defer = true
      script.addEventListener('load', () => resolve(), { once: true })
      script.addEventListener('error', () => {
        gsiScriptPromise = null
        script.remove()
        reject(new Error('gsi script'))
      }, { once: true })
      document.head.appendChild(script)
    })
  }
  return gsiScriptPromise
}

const GoogleIcon = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" style={{ flexShrink: 0 }}>
    <path d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" fill="#4285F4"/>
    <path d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z" fill="#34A853"/>
    <path d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" fill="#FBBC05"/>
    <path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z" fill="#EA4335"/>
  </svg>
)

function translateError(msg: string): string {
  if (msg.includes('Invalid login credentials'))       return 'Email ou senha incorretos.'
  if (msg.includes('Email not confirmed'))             return 'Confirme seu email antes de entrar.'
  if (msg.includes('User already registered'))         return 'Email já cadastrado. Tente entrar.'
  if (msg.includes('Password should be at least'))     return 'A senha deve ter pelo menos 6 caracteres.'
  if (msg.includes('Unable to validate email'))        return 'Email inválido.'
  if (msg.includes('signup is disabled'))              return 'Cadastros temporariamente desativados.'
  return 'Algo deu errado. Tente novamente.'
}

function authErrorMessage(value: string | null): string | null {
  if (value === 'google') return 'Não foi possível entrar com o Google. Tente novamente.'
  if (value) return 'Não foi possível concluir a autenticação. Tente novamente.'
  return null
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  )
}

function LoginForm() {
  const router = useRouter()
  const searchParams = useSearchParams()

  // Destino pós-login: `next` explícito > intenção de plano (`?plan=`, que o
  // CTA "Começar com <plano>" da landing põe na URL) > cookie sn_intent que o
  // mesmo CTA já gravou > /app. A intenção vira /app/billing?…&resume=1 — é
  // assim que o cadastro termina no checkout do plano escolhido, e não no
  // /app genérico. O destino viaja pelos três caminhos de auth abaixo (senha,
  // e-mail de confirmação, Google) sem que nenhum precise conhecer a regra.
  const planIntent = useMemo(() => intentFromSearchParams(searchParams), [searchParams])
  const nextPath = useMemo(() => {
    const explicit = internalNextPath(searchParams.get('next'))
    if (explicit) return explicit
    const intent = planIntent ?? readIntentCookie()
    return intent ? intentResumePath(intent) : '/app'
  }, [searchParams, planIntent])

  // `?plan=` na URL grava o cookie de intenção mesmo quando o CTA não rodou
  // JS (link colado, aba nova): o binder de atribuição lê esse cookie no
  // primeiro acesso ao /app para registrar `plan_intent` no cadastro.
  useEffect(() => {
    if (planIntent) writeIntentCookie(planIntent)
  }, [planIntent])

  // Destino pós-login pro caminho do GIS: o login_uri precisa ser FIXO (match
  // exato com a redirect URI autorizada no client OAuth), então o next viaja
  // num cookie de curta duração que o POST /auth/google lê. SameSite=None
  // porque o POST do Google é cross-site (igual ao cookie de nonce).
  useEffect(() => {
    const secure = window.location.protocol === 'https:'
    document.cookie =
      `${LOGIN_NEXT_COOKIE}=${encodeURIComponent(nextPath)}; path=/; max-age=${LOGIN_NEXT_MAX_AGE}` +
      (secure ? '; SameSite=None; Secure' : '; SameSite=Lax')
  }, [nextPath])

  const [mode,          setMode]          = useState<Mode>(searchParams.get('mode') === 'signup' ? 'signup' : 'login')
  const [email,         setEmail]         = useState('')
  const [password,      setPassword]      = useState('')
  const [loading,       setLoading]       = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [googleHovered, setGoogleHovered] = useState(false)
  const [submitHovered, setSubmitHovered] = useState(false)
  const [error,         setError]         = useState<string | null>(() => authErrorMessage(searchParams.get('error')))
  const [success,       setSuccess]       = useState<string | null>(null)

  const { resolvedTheme } = useTheme()
  const captchaRef = useRef<TurnstileHandle>(null)
  const googleBtnRef = useRef<HTMLDivElement>(null)
  const nonceFetchRef = useRef<Promise<string> | null>(null)
  const googleReadyRef = useRef(false)
  const [googleReady,    setGoogleReady]    = useState(false)
  const [googleFallback, setGoogleFallback] = useState(!process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID)

  // Clear feedback ao alternar Entrar/Criar conta. Não limpar por email/password:
  // autofill (extensões/Chrome) dispara input nos campos logo após o load e
  // apagaria o banner de erro vindo por ?error= antes do usuário ler.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setError(null); setSuccess(null) }, [mode])

  // Monta o botão oficial do Google (re-renderiza quando o tema resolve/muda).
  // O nonce é mintado UMA vez por carga da página (ref compartilhada): re-runs
  // por tema/StrictMode reusam o mesmo hash — cada GET remintaria o cookie e o
  // botão já renderizado ficaria com hash de um nonce sobrescrito.
  useEffect(() => {
    if (googleFallback) return
    let cancelled = false
    const timers: number[] = []

    async function mountGoogleButton() {
      try {
        nonceFetchRef.current ??= fetch('/auth/google', { cache: 'no-store' })
          .then(res => {
            if (!res.ok) throw new Error('nonce')
            return res.json() as Promise<{ nonce: string }>
          })
          .then(data => data.nonce)
        const nonce = await nonceFetchRef.current.catch((err: unknown) => {
          nonceFetchRef.current = null // permite nova tentativa num próximo run
          throw err
        })

        let gsiTimeout: number | undefined
        await Promise.race([
          loadGsiScript(),
          new Promise<never>((_, reject) => {
            gsiTimeout = window.setTimeout(() => reject(new Error('gsi timeout')), 10_000)
            timers.push(gsiTimeout)
          }),
        ])
        window.clearTimeout(gsiTimeout) // a race já venceu — sem rejection órfã aos 10s

        const el = googleBtnRef.current
        if (cancelled || !el || !window.google) return

        window.google.accounts.id.initialize({
          client_id: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID!,
          ux_mode: 'redirect',
          // FIXO — a doc do GIS exige match exato com a redirect URI
          // autorizada; o destino pós-login viaja no cookie sn_login_next.
          login_uri: `${window.location.origin}/auth/google`,
          nonce,
          use_fedcm_for_prompt: true,
          itp_support: true,
        })
        if (googleReadyRef.current) {
          // Re-render (troca de tema): volta o skeleton enquanto o novo iframe pinta
          googleReadyRef.current = false
          setGoogleReady(false)
        }
        el.innerHTML = ''
        window.google.accounts.id.renderButton(el, {
          type: 'standard',
          theme: resolvedTheme === 'light' ? 'outline' : 'filled_black',
          size: 'large',
          text: 'continue_with',
          shape: 'rectangular',
          logo_alignment: 'left',
          width: Math.min(el.offsetWidth || 380, 400),
          locale: 'pt-BR',
        })

        // Só tira o skeleton quando o iframe do botão realmente pintar (em rede
        // lenta o renderButton retorna com o iframe ainda vazio), com teto de 3s.
        const markReady = () => {
          if (cancelled) return
          googleReadyRef.current = true
          setGoogleReady(true)
        }
        const iframe = el.querySelector('iframe')
        if (iframe) {
          iframe.addEventListener('load', markReady, { once: true })
          timers.push(window.setTimeout(markReady, 3000))
        } else {
          markReady()
        }
      } catch {
        // Nunca rebaixar um botão que já funciona (ex.: refetch falhou na troca
        // de tema) — o fallback expõe o domínio supabase.co no consent.
        if (!cancelled && !googleReadyRef.current) setGoogleFallback(true)
      }
    }

    mountGoogleButton()
    return () => {
      cancelled = true
      timers.forEach(t => window.clearTimeout(t))
    }
  }, [googleFallback, resolvedTheme])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)

    const supabase = createClient()
    // Token do Turnstile (uso único): renovado depois de cada tentativa.
    const captchaToken = await captchaRef.current?.getToken()
    captchaRef.current?.reset()

    if (mode === 'login') {
      const { error } = await supabase.auth.signInWithPassword({ email, password, options: { captchaToken } })
      if (error) {
        setError(isCaptchaError(error) ? CAPTCHA_FAILED_MESSAGE : translateError(error.message))
        setLoading(false)
      }
      else        { router.push(nextPath) }
    } else {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          captchaToken,
          emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}`,
          // Origem e destino gravados na conta: o link de confirmação costuma
          // abrir em OUTRO navegador (app de e-mail), onde estes cookies não
          // existem — ver lib/analytics/signup-attribution.ts.
          data: {
            ...signupAttributionMetadata({
              attribution: parseAttributionCookie(readBrowserCookie(ATTRIBUTION_COOKIE)),
              anonymousId: readBrowserCookie(ANON_COOKIE),
              next: nextPath,
            }),
            spn_referrer_id: referralId(readBrowserCookie(REFERRAL_COOKIE)),
          },
        },
      })
      if (error) {
        // Senha vazada/fraca recusada pelo Supabase vem com motivo próprio —
        // a mensagem genérica fazia a pessoa repetir a mesma senha.
        setError(
          isCaptchaError(error)
            ? CAPTCHA_FAILED_MESSAGE
            : weakPasswordMessage(error) ?? translateError(error.message),
        )
        setLoading(false)
      } else if (data.session) {
        // Sessão na hora = confirmação de e-mail desligada: o cadastro acabou
        // aqui e não passa pelo /auth/callback, que marcaria signup=1.
        router.push(withSignupFlag(nextPath))
      } else {
        setSuccess('Verifique seu email para confirmar o cadastro.')
        setLoading(false)
      }
    }
  }

  async function signInWithGoogle() {
    setGoogleLoading(true)
    const supabase = createClient()
    await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}` },
    })
  }

  const inputStyle: React.CSSProperties = {
    width: '100%', padding: '13px 16px',
    background: 'var(--color-input)',
    border: '0.5px solid var(--color-input-border)',
    borderRadius: 10, fontSize: 14, color: 'var(--color-text-primary)',
    outline: 'none', letterSpacing: '-0.01em',
    transition: 'border-color 0.15s',
  }

  return (
    <main style={{
      minHeight: '100vh', background: 'var(--color-bg)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      padding: '40px 24px', position: 'relative', overflow: 'hidden',
    }}>

      {/* Placeholder color for dark inputs */}
      <style>{`.spn-input::placeholder { color: var(--color-text-tertiary); }`}</style>

      {/* Ambient glow */}
      <div style={{
        position: 'fixed', inset: 0,
        background: 'radial-gradient(ellipse 70% 50% at 50% 40%, var(--color-surface-subtle) 0%, transparent 70%)',
        pointerEvents: 'none',
      }} />

      <div style={{
        width: '100%', maxWidth: 380,
        display: 'flex', flexDirection: 'column', alignItems: 'center',
        position: 'relative',
      }}>

        {/* Brand lockup */}
        <div style={{ marginBottom: 44, color: 'var(--color-text-primary)' }}>
          <Brandmark size={28} />
        </div>

        {/* Mode toggle */}
        <div style={{
          display: 'flex', width: '100%', marginBottom: 28,
          background: 'var(--color-surface)',
          border: '0.5px solid var(--color-border)',
          borderRadius: 10, padding: 3,
        }}>
          {(['login', 'signup'] as const).map(m => (
            <button key={m} onClick={() => setMode(m)} style={{
              flex: 1, padding: '9px 0', borderRadius: 8,
              fontSize: 13, fontWeight: 500, letterSpacing: '-0.01em',
              cursor: 'pointer', border: 'none',
              background: mode === m ? 'var(--color-surface-hover)' : 'transparent',
              color: mode === m ? 'var(--color-text-primary)' : 'var(--color-text-tertiary)',
              transition: 'all 0.15s ease',
            }}>
              {m === 'login' ? 'Entrar' : 'Criar conta'}
            </button>
          ))}
        </div>

        {/* Error banner */}
        {error && (
          <div style={{
            width: '100%', padding: '11px 14px', borderRadius: 9, marginBottom: 16,
            background: 'var(--color-error-bg)', border: '0.5px solid var(--color-error-border)',
            fontSize: 13, color: 'var(--color-error)', letterSpacing: '-0.01em', lineHeight: 1.5,
          }}>
            {error}
          </div>
        )}

        {/* Success banner */}
        {success && (
          <div style={{
            width: '100%', padding: '11px 14px', borderRadius: 9, marginBottom: 16,
            background: 'var(--color-accent-bg)', border: '0.5px solid var(--color-accent-border)',
            fontSize: 13, color: 'var(--color-accent)', letterSpacing: '-0.01em', lineHeight: 1.5,
          }}>
            {success}
          </div>
        )}

        {/* Form */}
        {!success && (
          <form onSubmit={handleSubmit} style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input
              className="spn-input"
              type="email"
              placeholder="seu@email.com"
              value={email}
              onChange={e => setEmail(e.target.value)}
              required
              autoComplete="email"
              style={inputStyle}
              onFocus={e  => { e.currentTarget.style.borderColor = 'var(--color-border-focus)' }}
              onBlur={e   => { e.currentTarget.style.borderColor = 'var(--color-input-border)'  }}
            />
            <input
              className="spn-input"
              type="password"
              placeholder={mode === 'signup' ? 'Senha (mín. 6 caracteres)' : 'Senha'}
              value={password}
              onChange={e => setPassword(e.target.value)}
              required
              minLength={6}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              style={inputStyle}
              onFocus={e  => { e.currentTarget.style.borderColor = 'var(--color-border-focus)' }}
              onBlur={e   => { e.currentTarget.style.borderColor = 'var(--color-input-border)'  }}
            />

            <TurnstileWidget ref={captchaRef} gap={10} />

            <button
              type="submit"
              disabled={loading}
              onMouseEnter={() => setSubmitHovered(true)}
              onMouseLeave={() => setSubmitHovered(false)}
              style={{
                width: '100%', padding: '14px 24px', marginTop: 2,
                background: loading ? 'var(--color-surface-hover)' : submitHovered ? 'var(--color-inverse-hover)' : 'var(--color-inverse)',
                border: 'none', borderRadius: 10,
                fontSize: 14, fontWeight: 500, letterSpacing: '-0.01em',
                color: loading ? 'var(--color-text-tertiary)' : 'var(--color-inverse-foreground)',
                cursor: loading ? 'default' : 'pointer',
                transform: submitHovered && !loading ? 'translateY(-1px)' : 'translateY(0)',
                boxShadow: submitHovered && !loading ? 'var(--shadow-md)' : 'none',
                transition: 'all 0.15s ease',
              }}
            >
              {loading ? 'Aguarde...' : mode === 'login' ? 'Entrar' : 'Criar conta'}
            </button>

            {mode === 'login' && (
              <div style={{ textAlign: 'right', marginTop: 2 }}>
                <a href="/forgot-password" style={{
                  fontSize: 11, color: 'var(--color-text-tertiary)',
                  letterSpacing: '-0.005em', textDecoration: 'none',
                }}>
                  Esqueci minha senha
                </a>
              </div>
            )}
          </form>
        )}

        {/* Divider */}
        <div style={{
          width: '100%', display: 'flex', alignItems: 'center', gap: 12,
          margin: '24px 0 12px',
        }}>
          <div style={{ flex: 1, height: '0.5px', background: 'var(--color-border)' }} />
          <span style={{ fontSize: 10, color: 'var(--color-text-tertiary)', letterSpacing: '0.06em', textTransform: 'uppercase' as const }}>ou</span>
          <div style={{ flex: 1, height: '0.5px', background: 'var(--color-border)' }} />
        </div>

        {/* Google button — GIS oficial; fallback signInWithOAuth se GIS indisponível */}
        {!googleFallback ? (
          <div style={{ width: '100%', marginBottom: 20, minHeight: 44, position: 'relative' }}>
            <div ref={googleBtnRef} style={{ display: 'flex', justifyContent: 'center' }} />
            {!googleReady && (
              <div style={{
                position: 'absolute', inset: 0,
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12,
                background: 'var(--color-surface)',
                border: '0.5px solid var(--color-border-strong)',
                borderRadius: 10, fontSize: 14, fontWeight: 500, letterSpacing: '-0.01em',
                color: 'var(--color-text-tertiary)',
                pointerEvents: 'none',
              }}>
                <GoogleIcon />
                Continuar com Google
              </div>
            )}
          </div>
        ) : (
          <button
            onClick={signInWithGoogle}
            disabled={googleLoading}
            onMouseEnter={() => setGoogleHovered(true)}
            onMouseLeave={() => setGoogleHovered(false)}
            style={{
              width: '100%', marginBottom: 20,
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12,
              padding: '14px 24px',
              background: googleHovered ? 'var(--color-surface-hover)' : 'var(--color-surface)',
              border: `0.5px solid ${googleHovered ? 'var(--color-border-focus)' : 'var(--color-border-strong)'}`,
              borderRadius: 10, fontSize: 14, fontWeight: 500, letterSpacing: '-0.01em',
              color: googleLoading ? 'var(--color-text-tertiary)' : 'var(--color-text-primary)',
              cursor: googleLoading ? 'default' : 'pointer',
              transform: googleHovered && !googleLoading ? 'translateY(-1px)' : 'translateY(0)',
              boxShadow: googleHovered && !googleLoading ? 'var(--shadow-md)' : 'none',
              transition: 'all 0.2s ease',
            }}
          >
            <GoogleIcon />
            {googleLoading ? 'Redirecionando...' : 'Continuar com Google'}
          </button>
        )}

        {/* Aceite legal — vínculo de concordância no cadastro/login */}
        <p style={{
          fontSize: 11, color: 'var(--color-text-tertiary)',
          textAlign: 'center', lineHeight: 1.6, letterSpacing: '-0.005em',
          margin: '0 0 20px',
        }}>
          Ao continuar, você concorda com os{' '}
          <a href="/termos" style={{ color: 'var(--color-text-tertiary)', textDecoration: 'underline', textUnderlineOffset: 2 }}>
            Termos de Uso
          </a>
          {' '}e a{' '}
          <a href="/privacidade" style={{ color: 'var(--color-text-tertiary)', textDecoration: 'underline', textUnderlineOffset: 2 }}>
            Política de Privacidade
          </a>.
        </p>

        {/* Trust signals */}
        <div style={{
          display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center',
          gap: 8, fontSize: 10, color: 'var(--color-text-tertiary)', letterSpacing: '0.02em',
        }}>
          {(['80 nodes grátis', 'Sem cartão', 'Suporte em português'] as const).map((item, i, arr) => (
            <span key={item} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {item}
              {i < arr.length - 1 && <span style={{ opacity: 0.45 }}>·</span>}
            </span>
          ))}
        </div>

        {/* Instalar como aplicativo — último lugar da tela, no registro mais
            baixo da hierarquia: quem veio fazer login veio fazer login. Só
            existe quando o navegador oferece instalação e o app ainda não
            está instalado (mesmo hook do item da sidebar). */}
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 18 }}>
          <InstallLink
            label="Instalar o SpaceNode no computador"
            style={{
              fontFamily: 'inherit',
              fontSize: 11,
              fontWeight: 400,
              background: 'none',
              border: 0,
              padding: 0,
              color: 'var(--color-text-tertiary)',
              cursor: 'pointer',
              textDecoration: 'underline',
              textUnderlineOffset: 3,
            }}
          />
        </div>

      </div>
    </main>
  )
}
