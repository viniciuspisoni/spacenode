'use client'

// Identidade do escritório — SpaceNode 3.0 (dez/2026).
//
// Na identidade do 3.0, como o Blocos 3D 3.0 e a Equipe 3.0
// (IdentityEditor.module.css): preto/off-white, Geist 600, eyebrow, hairline,
// pílula. Sem vidro. Título grande que acompanha o preenchimento; palco à
// esquerda com a prévia do link do cliente (computador/celular) e "Onde
// aparece"; painel numerado à direita: 01 Logo, 02 O escritório, 03 Contato,
// 04 Cor de acento, 05 Rodapé, e o salvar.
//
// Para o usuário (ver docs/SPACENODE-3.0-IDENTIDADE.md):
//   • prévia do link inteiro — cabeçalho, título com a cor, rodapé com
//     site/Instagram, mensagem e atribuição
//   • cor própria do escritório (seletor + #hex), além das sugestões
//   • logo por clique ou arrastando o arquivo
//   • erro no próprio campo, com as mesmas regras do servidor
//     (lib/spaces/identity-form)
//   • "Salvar" só acende com alteração; desfazer; aviso ao sair sem salvar
//
// O papel da prévia continua CLARO nos dois temas: simula o que o cliente vê.

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import type { ArchitectIdentity, AccentColorMode } from '@/lib/spaces/types'
import type { PlanId } from '@/lib/plans'
import { DEFAULT_ACCENT } from '@/lib/spaces/identity'
import { LOGO_FORMATS_LABEL, LOGO_MAX_BYTES, LOGO_MIME_TYPES } from '@/lib/spaces/logo-upload'
import {
  IDENTITY_LIMITS, normalizeHex, normalizeIdentityText, parseSocialLink,
  type IdentityField,
} from '@/lib/spaces/identity-form'
import st from './IdentityEditor.module.css'

const ACCENT_PRESETS = ['#bdc2c8', '#2a4877', '#a33d3d', '#ba7517', '#5b5b5b', '#c2865b', '#1d9e75']

/** Como os campos ficam no formulário — e o retrato do que está salvo. */
interface Draft {
  name:        string
  subtitle:    string
  email:       string
  social:      string
  footer:      string
  accentMode:  AccentColorMode
  accentFixed: string
  whiteLabel:  boolean
}

function draftFrom(idn: ArchitectIdentity | null): Draft {
  return {
    name:        idn?.name ?? '',
    subtitle:    idn?.subtitle ?? '',
    email:       idn?.email_contact ?? '',
    social:      idn?.social_link ?? '',
    footer:      idn?.footer_message ?? '',
    accentMode:  idn?.accent_color_mode ?? 'derived_from_dna',
    accentFixed: normalizeHex(idn?.accent_color_fixed ?? '') ?? ACCENT_PRESETS[0],
    whiteLabel:  idn?.white_label_enabled ?? false,
  }
}

const sameDraft = (a: Draft, b: Draft) =>
  (Object.keys(a) as (keyof Draft)[]).every(k => a[k] === b[k])

interface Props {
  initialIdentity:    ArchitectIdentity | null
  planId:             PlanId
  planName:           string
  whiteLabelAllowed:  boolean
}

export function IdentityEditor({ initialIdentity, planName, whiteLabelAllowed }: Props) {
  const [saved, setSaved] = useState<Draft>(() => draftFrom(initialIdentity))
  const [draft, setDraft] = useState<Draft>(saved)
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft(d => ({ ...d, [k]: v }))

  // Logo: o salvo (URL assinada) e o escolhido agora (arquivo + blob).
  const [savedLogo, setSavedLogo] = useState<string | null>(initialIdentity?.logo_url ?? null)
  const [logoFile, setLogoFile]   = useState<File | null>(null)
  const [logoBlob, setLogoBlob]   = useState<string | null>(null)
  const [logoRemoved, setLogoRemoved] = useState(false)
  const [dragging, setDragging]   = useState(false)
  const [device, setDevice]       = useState<'desk' | 'phone'>('desk')
  const fileRef = useRef<HTMLInputElement | null>(null)

  const [hexInput, setHexInput] = useState(draft.accentFixed)
  const [touched, setTouched]   = useState<Partial<Record<IdentityField, boolean>>>({})
  const [saving, setSaving]     = useState(false)
  const [error, setError]       = useState<string | null>(null)
  const [savedNote, setSavedNote] = useState<string | null>(null)

  const logoPreview = logoBlob ?? (logoRemoved ? null : savedLogo)
  const logoDirty   = !!logoFile || (logoRemoved && savedLogo !== null)
  const dirty       = logoDirty || !sameDraft(draft, saved)

  const check = useMemo(() => normalizeIdentityText({
    name: draft.name, subtitle: draft.subtitle, email: draft.email, social: draft.social, footer: draft.footer,
  }), [draft.name, draft.subtitle, draft.email, draft.social, draft.footer])
  const social = parseSocialLink(draft.social)

  const fieldError = (f: IdentityField) => (touched[f] ? check.errors[f] : undefined)

  // Libera o blob ao trocar de arquivo ou sair da tela.
  useEffect(() => () => { if (logoBlob) URL.revokeObjectURL(logoBlob) }, [logoBlob])

  // Sair (fechar aba, recarregar) com alteração não salva pergunta antes.
  useEffect(() => {
    if (!dirty) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  // "Salvo" some sozinho.
  useEffect(() => {
    if (!savedNote) return
    const t = setTimeout(() => setSavedNote(null), 6000)
    return () => clearTimeout(t)
  }, [savedNote])

  function pickFile(f: File | null | undefined) {
    if (!f) return
    if (!(LOGO_MIME_TYPES as readonly string[]).includes(f.type)) {
      setError(`Formato de logo não suportado. Envie ${LOGO_FORMATS_LABEL}.`)
      return
    }
    if (f.size > LOGO_MAX_BYTES) {
      setError('O logo passa de 2 MB. Exporte em tamanho menor (500 px de largura já basta).')
      return
    }
    setError(null)
    setLogoFile(f)
    setLogoRemoved(false)
    setLogoBlob(URL.createObjectURL(f))
  }

  function removeLogo() {
    setLogoFile(null)
    setLogoBlob(null)
    setLogoRemoved(true)
  }

  function pickAccent(hex: string) {
    set('accentMode', 'fixed')
    set('accentFixed', hex)
    setHexInput(hex)
  }

  function undo() {
    setDraft(saved)
    setHexInput(saved.accentFixed)
    setLogoFile(null)
    setLogoBlob(null)
    setLogoRemoved(false)
    setTouched({})
    setError(null)
  }

  async function handleSave() {
    setError(null)
    setTouched({ name: true, subtitle: true, email: true, social: true, footer: true })
    const firstError = Object.values(check.errors)[0]
    if (firstError) {
      setError('Confira os campos marcados antes de salvar.')
      return
    }
    setSaving(true)
    try {
      const fd = new FormData()
      fd.append('name', draft.name)
      fd.append('subtitle', draft.subtitle)
      fd.append('email_contact', draft.email)
      fd.append('social_link', draft.social)
      fd.append('footer_message', draft.footer)
      fd.append('accent_color_mode', draft.accentMode)
      if (draft.accentMode === 'fixed') fd.append('accent_color_fixed', draft.accentFixed)
      fd.append('white_label_enabled', draft.whiteLabel && whiteLabelAllowed ? '1' : '0')
      if (logoFile) fd.append('logo', logoFile)
      else if (logoRemoved && savedLogo !== null) fd.append('remove_logo', '1')

      const res = await fetch('/api/users/me/identity', { method: 'PUT', body: fd })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error ?? 'Não foi possível salvar. Tente de novo.')

      const idn = data.identity as ArchitectIdentity
      const next = draftFrom(idn)
      setSaved(next)
      setDraft(next)
      setHexInput(next.accentFixed)
      setSavedLogo(idn.logo_url)
      setLogoFile(null)
      setLogoBlob(null)
      setLogoRemoved(false)
      setTouched({})
      setSavedNote(`Salvo às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  // Quanto da identidade está preenchida — o que o cliente vai ver.
  const steps = [
    { done: !!logoPreview,          label: 'logo' },
    { done: !!draft.name.trim(),    label: 'nome' },
    { done: !!draft.subtitle.trim(), label: 'subtítulo' },
    { done: !!draft.email.trim() && !check.errors.email, label: 'e-mail' },
    { done: !!social,               label: 'site ou Instagram' },
  ]
  const doneCount = steps.filter(s => s.done).length
  const missing   = steps.filter(s => !s.done).map(s => s.label)

  const accent = draft.accentMode === 'fixed' ? draft.accentFixed : DEFAULT_ACCENT
  const showAttribution = !(draft.whiteLabel && whiteLabelAllowed)
  const emailOk = !!draft.email.trim() && !check.errors.email
  const officeName = draft.name.trim()
  const pad2 = (n: number) => String(n).padStart(2, '0')

  // Título grande que acompanha o preenchimento (como o Blocos 3D).
  const titleMain = officeName ? `${officeName}.` : 'Sua marca nas apresentações.'
  const titleSub = doneCount === steps.length
    ? 'Identidade completa.'
    : doneCount === 0 ? 'Comece pelo logo e pelo nome.' : `${doneCount} de ${steps.length} preenchidos.`

  const sectionDone = {
    logo:    !!logoPreview,
    office:  !!officeName,
    contact: emailOk || !!social,
  }

  const dropHandlers = {
    onDragOver:  (e: React.DragEvent) => { e.preventDefault(); setDragging(true) },
    onDragLeave: () => setDragging(false),
    onDrop:      (e: React.DragEvent) => { e.preventDefault(); setDragging(false); pickFile(e.dataTransfer.files?.[0]) },
  }

  const touch = (f: IdentityField) => () => setTouched(t => ({ ...t, [f]: true }))

  return (
    <div className={st.page}>
      <div className={st.wrap}>
        <header className={`${st.section} ${st.hero}`}>
          <div className={st.heroTop}>
            <p className={st.eyebrow}>Identidade</p>
            <div className={st.heroLinks}>
              <Link href="/app/spaces" className={st.linkCta}>Meus Spaces</Link>
              <Link href="/app/billing" className={st.badge}>
                <span className={st.dot} aria-hidden="true" />
                Plano <b>{planName}</b>
              </Link>
            </div>
          </div>
          <h1 className={st.title}>
            {titleMain}
            <span>{titleSub}</span>
          </h1>
        </header>

        <section className={`${st.section} ${st.work}`} aria-label="Identidade do escritório">
          {/* ── Palco: prévia do link do cliente ── */}
          <div className={st.stage}>
            <div className={st.stageBar}>
              <p className={st.eyebrow}>Prévia · link do cliente</p>
              <div className={st.tabs} role="group" aria-label="Tela da prévia">
                <button type="button" className={st.tab} aria-pressed={device === 'desk'} onClick={() => setDevice('desk')}>
                  Computador
                </button>
                <button type="button" className={st.tab} aria-pressed={device === 'phone'} onClick={() => setDevice('phone')}>
                  Celular
                </button>
              </div>
            </div>

            <div className={st.stageBox}>
              <article className={`${st.paper} ${device === 'desk' ? st.paperDesk : st.paperPhone}`}
                aria-label="Prévia do link do cliente">
                <header className={st.pHeader} style={{ borderBottomColor: accent }}>
                  <div className={st.pBrand}>
                    {logoPreview
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={logoPreview} alt="" className={st.pLogo} />
                      : <span className={st.pMark} style={{ background: accent }} />}
                    <div style={{ minWidth: 0 }}>
                      <div className={`${st.pName} ${officeName ? '' : st.pPlaceholder}`}>
                        {officeName || 'Nome do escritório'}
                      </div>
                      {draft.subtitle.trim() && <div className={st.pMuted}>{draft.subtitle.trim()}</div>}
                    </div>
                  </div>
                  {emailOk && <span className={st.pEmail}>{draft.email.trim().toLowerCase()}</span>}
                </header>

                <div className={st.pKicker}>Apresentação para cliente</div>
                <div className={st.pTitle}>Residência Jardins</div>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/demo-render.jpg" alt="" className={st.pHero} />
                <div className={st.pSection}>
                  <span className={st.pBar} style={{ background: accent }} />
                  Iluminação
                </div>
                <div className={st.pGrid}>
                  {[0, 1, 2].map(i => <span key={i} className={st.pThumb} />)}
                </div>

                <footer className={st.pFooter}>
                  <div style={{ minWidth: 0 }}>
                    <span className={officeName ? '' : st.pPlaceholder}>{officeName || 'Nome do escritório'}</span>
                    {social && <><span className={st.pSep} aria-hidden="true">·</span>{social.label}</>}
                    {draft.footer.trim() && <div className={st.pMuted}>{draft.footer.trim()}</div>}
                  </div>
                  {showAttribution && <span className={st.pAttr}>criado com spacenode</span>}
                </footer>
              </article>
            </div>

          </div>

          {/* ── Painel ── */}
          <aside className={st.panel}>
            <div className={st.block}>
              <div className={st.blockHead}>
                <span className={`${st.blockN} ${sectionDone.logo ? st.blockDone : ''}`}>{pad2(1)}</span>
                <h2 className={st.h2}>Logo</h2>
              </div>
              <input ref={fileRef} type="file" accept={LOGO_MIME_TYPES.join(',')} hidden
                onChange={e => { pickFile(e.target.files?.[0]); e.target.value = '' }} />
              <div className={st.logoRow} {...dropHandlers}>
                <button type="button"
                  className={`${st.logoBtn} ${logoPreview ? st.logoFull : ''} ${dragging ? st.logoOn : ''}`}
                  onClick={() => fileRef.current?.click()}
                  aria-label={logoPreview ? 'Trocar logo' : 'Enviar logo'}>
                  {logoPreview
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={logoPreview} alt="" />
                    : <span aria-hidden="true">+</span>}
                </button>
                <div className={st.logoText}>
                  <b>{logoPreview ? (logoFile ? logoFile.name : 'Logo do escritório') : 'Arraste aqui ou clique.'}</b>
                  <span>{LOGO_FORMATS_LABEL} até 2 MB. Fundo transparente fica melhor.</span>
                  {logoPreview && (
                    <div className={st.logoActions}>
                      <button type="button" className={st.linkCta} onClick={() => fileRef.current?.click()}>Trocar</button>
                      <button type="button" className={`${st.linkCta} ${st.linkDanger}`} onClick={removeLogo}>Remover</button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className={st.block}>
              <div className={st.blockHead}>
                <span className={`${st.blockN} ${sectionDone.office ? st.blockDone : ''}`}>{pad2(2)}</span>
                <h2 className={st.h2}>O escritório</h2>
              </div>
              <TextField id="idn-name" label="Nome" required value={draft.name}
                max={IDENTITY_LIMITS.name} error={fieldError('name')}
                onChange={v => set('name', v)} onBlur={touch('name')}
                placeholder="Ex.: Studio Pisoni Arquitetura" />
              <TextField id="idn-sub" label="Subtítulo" value={draft.subtitle}
                max={IDENTITY_LIMITS.subtitle} error={fieldError('subtitle')}
                onChange={v => set('subtitle', v)} onBlur={touch('subtitle')}
                placeholder="Ex.: arquitetura · interiores · paisagem" />
            </div>

            <div className={st.block}>
              <div className={st.blockHead}>
                <span className={`${st.blockN} ${sectionDone.contact ? st.blockDone : ''}`}>{pad2(3)}</span>
                <h2 className={st.h2}>Contato</h2>
              </div>
              <TextField id="idn-email" label="E-mail" type="email" value={draft.email}
                max={IDENTITY_LIMITS.email} error={fieldError('email')}
                onChange={v => set('email', v)} onBlur={touch('email')}
                placeholder="contato@escritorio.com"
                hint="O cliente clica e já abre um e-mail para você." />
              <TextField id="idn-social" label="Site ou Instagram" value={draft.social}
                max={IDENTITY_LIMITS.social} error={fieldError('social')}
                onChange={v => set('social', v)} onBlur={touch('social')}
                placeholder="@perfil ou escritorio.com.br"
                hint={social ? `No link aparece como ${social.label}.` : 'Aparece no rodapé do link do cliente.'} />
            </div>

            <div className={st.block}>
              <div className={st.blockHead}>
                <span className={st.blockN}>{pad2(4)}</span>
                <h2 className={st.h2}>Cor de acento</h2>
              </div>
              <div className={st.tabs} role="group" aria-label="Cor de acento">
                <button type="button" className={st.tab} aria-pressed={draft.accentMode === 'derived_from_dna'}
                  onClick={() => set('accentMode', 'derived_from_dna')}>
                  Do projeto
                </button>
                <button type="button" className={st.tab} aria-pressed={draft.accentMode === 'fixed'}
                  onClick={() => set('accentMode', 'fixed')}>
                  Do escritório
                </button>
              </div>
              {draft.accentMode === 'derived_from_dna' ? (
                <p className={st.hint}>
                  Cada projeto ganha a cor que mais se destaca na própria paleta. A prévia usa um cinza neutro.
                </p>
              ) : (
                <>
                  <div className={st.swatches} role="radiogroup" aria-label="Sugestões de cor">
                    {ACCENT_PRESETS.map(c => (
                      <button key={c} type="button" role="radio" aria-checked={draft.accentFixed === c}
                        title={c} aria-label={c} onClick={() => pickAccent(c)}
                        className={`${st.swatch} ${draft.accentFixed === c ? st.swatchOn : ''}`}
                        style={{ background: c }} />
                    ))}
                    <label title="Escolher outra cor"
                      className={`${st.swatch} ${st.swatchCustom} ${ACCENT_PRESETS.includes(draft.accentFixed) ? '' : st.swatchOn}`}>
                      <input type="color" value={draft.accentFixed} aria-label="Escolher outra cor"
                        onChange={e => pickAccent(e.target.value.toLowerCase())} className={st.colorInput} />
                      <span aria-hidden="true">+</span>
                    </label>
                  </div>
                  <div className={st.hexRow}>
                    <span className={st.hexChip} style={{ background: draft.accentFixed }} aria-hidden="true" />
                    <input
                      className={`${st.input} ${st.hex}`}
                      value={hexInput}
                      maxLength={7}
                      aria-label="Código da cor"
                      onChange={e => {
                        setHexInput(e.target.value)
                        const hex = normalizeHex(e.target.value)
                        if (hex && e.target.value.replace('#', '').length === 6) set('accentFixed', hex)
                      }}
                      onBlur={() => {
                        const hex = normalizeHex(hexInput)
                        if (hex) pickAccent(hex); else setHexInput(draft.accentFixed)
                      }}
                    />
                  </div>
                  <p className={st.hint}>A cor da sua marca: cole o código, ex. #2A4877.</p>
                </>
              )}
            </div>

            <div className={st.block}>
              <div className={st.blockHead}>
                <span className={st.blockN}>{pad2(5)}</span>
                <h2 className={st.h2}>Rodapé</h2>
              </div>
              <TextField id="idn-footer" label="Mensagem" value={draft.footer}
                max={IDENTITY_LIMITS.footer} error={fieldError('footer')}
                onChange={v => set('footer', v)} onBlur={touch('footer')}
                placeholder="Ex.: Apresentação confidencial" />
              <div className={st.field}>
                <span className={st.label}>Atribuição SpaceNode</span>
                <div className={st.tabs} role="group" aria-label="Atribuição SpaceNode">
                  <button type="button" className={st.tab} aria-pressed={!(draft.whiteLabel && whiteLabelAllowed)}
                    onClick={() => set('whiteLabel', false)}>
                    Mostrar
                  </button>
                  <button type="button" className={st.tab} aria-pressed={draft.whiteLabel && whiteLabelAllowed}
                    disabled={!whiteLabelAllowed}
                    title={whiteLabelAllowed ? undefined : 'Disponível a partir do plano Pro'}
                    onClick={() => set('whiteLabel', true)}>
                    Remover
                  </button>
                </div>
                {whiteLabelAllowed ? (
                  <p className={st.hint} style={{ marginTop: 0 }}>“criado com spacenode” no rodapé do link do cliente.</p>
                ) : (
                  <p className={st.hint} style={{ marginTop: 0 }}>
                    Remover é do plano Pro em diante.{' '}
                    <Link href="/app/billing" className={st.linkCta}>Ver planos</Link>
                  </p>
                )}
              </div>
            </div>

            <div className={st.save}>
              {error && <p className={st.error} role="alert">{error}</p>}
              <div className={st.saveRow}>
                <div className={`${st.status} ${dirty ? st.statusDirty : ''}`}>
                  <strong>
                    {dirty ? 'Alterações não salvas' : savedNote ?? (initialIdentity || savedLogo ? 'Tudo salvo' : 'Ainda não configurada')}
                  </strong>
                  {dirty ? (
                    <small>
                      <button type="button" className={st.linkCta} onClick={undo} disabled={saving}>Desfazer</button>
                    </small>
                  ) : (
                    <small>{missing.length ? `Falta: ${missing.join(', ')}.` : 'Pronta para os clientes.'}</small>
                  )}
                </div>
                <button type="button" className={st.cta} onClick={handleSave} disabled={!dirty || saving}>
                  {saving ? 'Salvando…' : 'Salvar'}
                </button>
              </div>
            </div>
          </aside>
        </section>

        <section className={`${st.section} ${st.more}`} aria-labelledby="idn-onde">
          <p className={st.eyebrow} id="idn-onde">Onde aparece</p>
          <div className={st.facts}>
            <Link href="/app/spaces" className={st.fact}>
              <strong>Link do cliente e Pack</strong>
              <span>Logo, nome, contato, cor e rodapé.</span>
            </Link>
            <Link href="/app/apresentar/prancha" className={st.fact}>
              <strong>Prancha</strong>
              <span>Nome do escritório.</span>
            </Link>
            <Link href="/app/apresentar/moodboard" className={st.fact}>
              <strong>Moodboard</strong>
              <span>Nome do escritório.</span>
            </Link>
          </div>
        </section>
      </div>
    </div>
  )
}

// ── Sub ───────────────────────────────────────────────────────

function TextField({ id, label, value, onChange, onBlur, placeholder, type = 'text', max, error, hint, required }: {
  id: string; label: string; value: string; onChange: (v: string) => void; onBlur: () => void
  placeholder?: string; type?: string; max: number; error?: string; hint?: string; required?: boolean
}) {
  const near = value.length > max * 0.8
  return (
    <div className={st.field}>
      <label htmlFor={id} className={st.label}>
        <span>{label}{required ? '' : ' · opcional'}</span>
        {near && <em>{value.length}/{max}</em>}
      </label>
      <input
        id={id}
        className={`${st.input} ${error ? st.inputError : ''}`}
        type={type}
        value={value}
        maxLength={max + 20}
        placeholder={placeholder}
        aria-invalid={!!error}
        aria-describedby={error || hint ? `${id}-msg` : undefined}
        onChange={e => onChange(e.target.value)}
        onBlur={onBlur}
      />
      {(error || hint) && (
        <p id={`${id}-msg`} className={`${st.hint} ${error ? st.hintError : ''}`} style={{ marginTop: 0 }}>
          {error ?? hint}
        </p>
      )}
    </div>
  )
}
