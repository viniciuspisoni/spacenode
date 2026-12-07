'use client'

// Identidade do escritório — layout SpaceNode 3.0 (dez/2026).
//
// No molde do Renderizar/Ampliar 3.0: painel de vidro à esquerda com os
// campos e o dock do "Salvar" colado embaixo; palco à direita com a prévia do
// link do cliente, que é onde a identidade aparece por inteiro.
//
// O que mudou para quem usa (ver docs/SPACENODE-3.0-IDENTIDADE.md):
//   • a prévia mostra o link inteiro — cabeçalho, título com a cor de acento
//     e rodapé com site/Instagram, mensagem e atribuição — não só o cabeçalho
//   • cor própria do escritório (seletor + #hex), além das sugestões
//   • logo por clique ou arrastando o arquivo
//   • erro aparece no campo, com as mesmas regras do servidor
//     (lib/spaces/identity-form)
//   • "Salvar" só acende com alteração; aviso ao sair com algo não salvo;
//     "Desfazer" volta ao que está salvo
//   • "Onde aparece": link do cliente/Pack por inteiro, Prancha e Moodboard
//     com o nome do escritório
//
// A prévia continua CLARA de propósito: simula um artefato que o cliente vê,
// e que não segue o tema da interface.

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import type { ArchitectIdentity, AccentColorMode } from '@/lib/spaces/types'
import type { PlanId } from '@/lib/plans'
import { Segmented } from '@/components/app/glass'
import { DEFAULT_ACCENT } from '@/lib/spaces/identity'
import { LOGO_FORMATS_LABEL, LOGO_MAX_BYTES, LOGO_MIME_TYPES } from '@/lib/spaces/logo-upload'
import {
  IDENTITY_LIMITS, normalizeHex, normalizeIdentityText, parseSocialLink,
  type IdentityField,
} from '@/lib/spaces/identity-form'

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

  return (
    <div className="spn-tool spn-render-workspace spn-identity">
      {/* ── Painel ─────────────────────────────────────────────── */}
      <div className="spn-tool-panel spn-glass">
        <div className="spn-render-controls">
          <div className="spn-tool-panel-body" style={S.panelBody}>
            <div style={S.topbar}>
              <h1 style={S.pageTitle}>Identidade</h1>
              <span style={S.progress} title={missing.length ? `Falta: ${missing.join(', ')}` : 'Identidade completa'}>
                {doneCount} de {steps.length}
              </span>
            </div>
            <p className="spn-hint" style={{ marginTop: -6 }}>
              Sua marca nas apresentações: link do cliente, Pack, Prancha e Moodboard.
            </p>

            {/* Logo */}
            <div className="spn-field" style={S.field}>
              <span className="spn-field-label">Logo</span>
              <input ref={fileRef} type="file" accept={LOGO_MIME_TYPES.join(',')} style={{ display: 'none' }}
                onChange={e => { pickFile(e.target.files?.[0]); e.target.value = '' }} />
              <div
                className="spn-glass spn-glass--raised"
                style={{ ...S.logoBox, ...(dragging ? S.logoBoxOn : null) }}
                onDragOver={e => { e.preventDefault(); setDragging(true) }}
                onDragLeave={() => setDragging(false)}
                onDrop={e => { e.preventDefault(); setDragging(false); pickFile(e.dataTransfer.files?.[0]) }}
              >
                <button type="button" style={S.logoThumb} onClick={() => fileRef.current?.click()}
                  aria-label={logoPreview ? 'Trocar logo' : 'Enviar logo'}>
                  {logoPreview
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={logoPreview} alt="" style={S.logoImg} />
                    : <span style={{ fontSize: 22, color: '#86868b', lineHeight: 1 }} aria-hidden>+</span>}
                </button>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                    {logoPreview ? (logoFile ? logoFile.name : 'Logo do escritório') : 'Arraste o arquivo ou clique'}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--color-text-tertiary)', marginTop: 2 }}>
                    {LOGO_FORMATS_LABEL} até 2 MB · fundo transparente fica melhor
                  </div>
                  <div style={{ display: 'flex', gap: 12, marginTop: 6 }}>
                    <button type="button" style={S.linkBtn} onClick={() => fileRef.current?.click()}>
                      {logoPreview ? 'trocar' : 'escolher arquivo'}
                    </button>
                    {logoPreview && (
                      <button type="button" style={{ ...S.linkBtn, color: 'var(--color-error)' }} onClick={removeLogo}>
                        remover
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <TextField id="idn-name" label="Nome do escritório" required value={draft.name}
              max={IDENTITY_LIMITS.name} error={fieldError('name')}
              onChange={v => set('name', v)} onBlur={() => setTouched(t => ({ ...t, name: true }))}
              placeholder="Ex.: Studio Pisoni Arquitetura" />

            <TextField id="idn-sub" label="Subtítulo" value={draft.subtitle}
              max={IDENTITY_LIMITS.subtitle} error={fieldError('subtitle')}
              onChange={v => set('subtitle', v)} onBlur={() => setTouched(t => ({ ...t, subtitle: true }))}
              placeholder="Ex.: arquitetura · interiores · paisagem" />

            <TextField id="idn-email" label="E-mail de contato" type="email" value={draft.email}
              max={IDENTITY_LIMITS.email} error={fieldError('email')}
              onChange={v => set('email', v)} onBlur={() => setTouched(t => ({ ...t, email: true }))}
              placeholder="contato@escritorio.com"
              hint="O cliente clica e já abre um e-mail para você." />

            <TextField id="idn-social" label="Site ou Instagram" value={draft.social}
              max={IDENTITY_LIMITS.social} error={fieldError('social')}
              onChange={v => set('social', v)} onBlur={() => setTouched(t => ({ ...t, social: true }))}
              placeholder="@perfil ou escritorio.com.br"
              hint={social ? `No link aparece como ${social.label}.` : 'Aparece no rodapé do link do cliente.'} />

            {/* Cor de acento */}
            <div className="spn-field" style={S.field}>
              <span className="spn-field-label">Cor de acento</span>
              <Segmented
                label="Cor de acento"
                value={draft.accentMode}
                onChange={v => set('accentMode', v)}
                items={[
                  { value: 'derived_from_dna', label: 'Do projeto' },
                  { value: 'fixed', label: 'Do escritório' },
                ]}
              />
              {draft.accentMode === 'derived_from_dna' ? (
                <p className="spn-hint">
                  Cada projeto ganha a cor que mais se destaca na própria paleta. A prévia usa um cinza neutro.
                </p>
              ) : (
                <div style={{ marginTop: 10 }}>
                  <div style={S.swatches} role="radiogroup" aria-label="Sugestões de cor">
                    {ACCENT_PRESETS.map(c => (
                      <button key={c} type="button" role="radio" aria-checked={draft.accentFixed === c}
                        title={c} aria-label={c} onClick={() => pickAccent(c)}
                        style={{ ...S.swatch, background: c, ...(draft.accentFixed === c ? S.swatchOn : null) }} />
                    ))}
                    <label title="Escolher outra cor" style={{ ...S.swatch, ...S.swatchCustom,
                      ...(ACCENT_PRESETS.includes(draft.accentFixed) ? null : { ...S.swatchOn, background: draft.accentFixed }) }}>
                      <input type="color" value={draft.accentFixed} aria-label="Escolher outra cor"
                        onChange={e => pickAccent(e.target.value.toLowerCase())} style={S.colorInput} />
                      {ACCENT_PRESETS.includes(draft.accentFixed) && <span aria-hidden>+</span>}
                    </label>
                  </div>
                  <input
                    className="spn-input"
                    style={{ marginTop: 10, fontVariantNumeric: 'tabular-nums', textTransform: 'uppercase' }}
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
                  <p className="spn-hint">Use a cor da sua marca: cole o código (ex.: #2A4877).</p>
                </div>
              )}
            </div>

            <TextField id="idn-footer" label="Mensagem de rodapé" value={draft.footer}
              max={IDENTITY_LIMITS.footer} error={fieldError('footer')}
              onChange={v => set('footer', v)} onBlur={() => setTouched(t => ({ ...t, footer: true }))}
              placeholder="Ex.: Apresentação confidencial · uso exclusivo do cliente" />

            {/* White-label */}
            <div className="spn-field" style={S.field}>
              <span className="spn-field-label">Atribuição SpaceNode</span>
              <Segmented
                label="Atribuição SpaceNode"
                value={draft.whiteLabel && whiteLabelAllowed ? 'off' : 'on'}
                onChange={v => set('whiteLabel', v === 'off')}
                items={[
                  { value: 'on', label: 'Mostrar' },
                  {
                    value: 'off', label: 'Remover',
                    disabled: !whiteLabelAllowed,
                    title: whiteLabelAllowed ? undefined : 'Disponível a partir do plano Pro',
                  },
                ]}
              />
              {whiteLabelAllowed ? (
                <p className="spn-hint">“criado com spacenode” no rodapé do link do cliente.</p>
              ) : (
                <p className="spn-hint">
                  Remover é do plano Pro em diante. Você está no {planName}.{' '}
                  <Link href="/app/billing" style={{ color: 'var(--color-text-secondary)' }}>Ver planos</Link>
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="spn-dock spn-glass spn-glass--chrome">
          {error && <div className="spn-error" role="alert" style={{ marginBottom: 10 }}>{error}</div>}
          <div className="spn-cost">
            <div className="spn-cost-figures">
              <div className="spn-cost-main" style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                {dirty ? 'Não salvo' : savedNote ?? (initialIdentity || savedLogo ? 'Tudo salvo' : 'Não configurada')}
              </div>
              <div className="spn-cost-sub">
                {dirty
                  ? <button type="button" style={S.linkBtn} onClick={undo} disabled={saving}>desfazer</button>
                  : missing.length ? `Falta: ${missing.join(', ')}` : 'Identidade completa'}
              </div>
            </div>
            <button type="button" className="spn-cta" onClick={handleSave} disabled={!dirty || saving}>
              {saving ? 'Salvando…' : 'Salvar identidade'}
            </button>
          </div>
        </div>
      </div>

      {/* ── Palco: prévia do link do cliente ──────────────────── */}
      <div className="spn-glass spn-render-stage" style={S.stage}>
        <div style={S.stageBody}>
          <div style={S.topbar}>
            <span style={S.pageTitle}>Prévia · link do cliente</span>
            <Link href="/app/spaces" style={S.linkBtn}>abrir meus Spaces →</Link>
          </div>

          <div style={S.paperWrap}>
            <article style={S.paper} aria-label="Prévia do link do cliente">
              <header style={{ ...S.pHeader, borderBottom: `2px solid ${accent}` }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                  {logoPreview
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={logoPreview} alt="" style={{ height: 36, width: 'auto', maxWidth: 140, objectFit: 'contain' }} />
                    : <span style={{ width: 36, height: 36, borderRadius: 999, background: accent, flexShrink: 0 }} />}
                  <div style={{ minWidth: 0 }}>
                    <div style={S.pName}>{draft.name.trim() || 'Nome do escritório'}</div>
                    {draft.subtitle.trim() && <div style={S.pMuted}>{draft.subtitle.trim()}</div>}
                  </div>
                </div>
                {emailOk && <span style={{ fontSize: 12, color: '#424245' }}>{draft.email.trim().toLowerCase()}</span>}
              </header>

              <div style={{ fontSize: 10.5, color: '#86868b', letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                Apresentação para Cliente
              </div>
              <div style={S.pTitle}>Residência Jardins</div>

              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/demo-render.jpg" alt="" style={S.pHero} />

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 18 }}>
                <span style={{ width: 3, height: 14, borderRadius: 2, background: accent }} />
                <span style={{ fontSize: 13, fontWeight: 500 }}>Iluminação</span>
              </div>
              <div style={S.pGrid}>
                {[0, 1, 2].map(i => <span key={i} style={{ ...S.pThumb, opacity: 1 - i * 0.18 }} />)}
              </div>

              <footer style={S.pFooter}>
                <div style={{ fontSize: 12, color: '#424245', minWidth: 0 }}>
                  {draft.name.trim() || 'Nome do escritório'}
                  {social && <><span style={{ color: '#c7c7cc', margin: '0 6px' }}>·</span>{social.label}</>}
                  {draft.footer.trim() && <div style={S.pMuted}>{draft.footer.trim()}</div>}
                </div>
                {showAttribution && (
                  <span style={{ fontSize: 10, color: '#86868b', letterSpacing: '0.04em' }}>criado com spacenode</span>
                )}
              </footer>
            </article>
          </div>

          <div style={S.where}>
            <span className="spn-field-label" style={{ marginBottom: 2 }}>Onde aparece</span>
            <WhereRow title="Link do cliente e Pack" detail="logo, nome, contato, cor e rodapé" href="/app/spaces" />
            <WhereRow title="Prancha" detail="nome do escritório" href="/app/apresentar/prancha" />
            <WhereRow title="Moodboard" detail="nome do escritório" href="/app/apresentar/moodboard" />
          </div>
        </div>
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
    <div className="spn-field" style={S.field}>
      <label htmlFor={id} className="spn-field-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span>{label}{required ? '' : ' · opcional'}</span>
        {near && <span style={{ letterSpacing: 0, fontVariantNumeric: 'tabular-nums' }}>{value.length}/{max}</span>}
      </label>
      <input
        id={id}
        className="spn-input"
        type={type}
        value={value}
        maxLength={max + 20}
        placeholder={placeholder}
        aria-invalid={!!error}
        aria-describedby={error || hint ? `${id}-msg` : undefined}
        onChange={e => onChange(e.target.value)}
        onBlur={onBlur}
        style={error ? { borderColor: 'var(--color-error)' } : undefined}
      />
      {(error || hint) && (
        <p id={`${id}-msg`} className="spn-hint" style={error ? { color: 'var(--color-error)' } : undefined}>
          {error ?? hint}
        </p>
      )}
    </div>
  )
}

function WhereRow({ title, detail, href }: { title: string; detail: string; href: string }) {
  return (
    <Link href={href} className="spn-glass spn-glass--raised" style={S.whereRow}>
      <span style={{ fontSize: 12.5, color: 'var(--color-text-primary)', fontWeight: 500 }}>{title}</span>
      <span style={{ fontSize: 11.5, color: 'var(--color-text-tertiary)', flex: 1 }}>{detail}</span>
      <span aria-hidden style={{ color: 'var(--color-text-tertiary)' }}>→</span>
    </Link>
  )
}

const S: Record<string, React.CSSProperties> = {
  panelBody: { display: 'flex', flexDirection: 'column', gap: 16 },
  field: { marginBottom: 0 },
  topbar: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexShrink: 0 },
  pageTitle: { margin: 0, fontSize: 10, letterSpacing: '0.24em', textTransform: 'uppercase', color: 'var(--color-text-tertiary)', fontWeight: 600 },
  progress: { fontSize: 11, color: 'var(--color-text-tertiary)', fontVariantNumeric: 'tabular-nums' },
  linkBtn: { fontSize: 11, color: 'var(--color-text-tertiary)', background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', textDecoration: 'none' },

  logoBox: { display: 'flex', alignItems: 'center', gap: 12, padding: 10, borderRadius: 'var(--r-inner)', border: '0.5px dashed var(--glass-line-strong)' },
  logoBoxOn: { borderColor: 'var(--color-border-focus)', background: 'var(--color-chip-hover)' },
  logoThumb: { width: 60, height: 60, flexShrink: 0, borderRadius: 10, background: '#fafafa', border: '0.5px solid rgba(0,0,0,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', cursor: 'pointer', padding: 6 },
  logoImg: { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' },

  swatches: { display: 'flex', gap: 8, flexWrap: 'wrap' },
  swatch: { width: 26, height: 26, borderRadius: 999, padding: 0, cursor: 'pointer', border: '0.5px solid var(--glass-line-strong)', position: 'relative' },
  swatchOn: { boxShadow: '0 0 0 2px var(--color-bg-elevated), 0 0 0 3.5px var(--color-text-primary)' },
  swatchCustom: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 15, color: 'var(--color-text-secondary)', overflow: 'hidden', background: 'conic-gradient(#e86a5c, #e8c25c, #7bc47f, #5ca8e8, #a77be8, #e86a5c)' },
  colorInput: { position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer', width: '100%', height: '100%' },

  // min-height fica no CSS (.spn-identity): no celular ela vira max-content.
  stage: { borderRadius: 'var(--r-card)', overflow: 'hidden', display: 'flex', flexDirection: 'column' },
  stageBody: { flex: 1, minHeight: 0, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 14 },
  paperWrap: { display: 'flex', justifyContent: 'center' },
  paper: { width: '100%', maxWidth: 720, background: '#fafafa', color: '#1a1a1a', borderRadius: 12, padding: '20px 22px 18px', boxShadow: '0 12px 40px rgba(0,0,0,0.18)' },
  pHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingBottom: 14, marginBottom: 14, flexWrap: 'wrap' },
  pName: { fontSize: 14, fontWeight: 500, letterSpacing: '-0.01em', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  pMuted: { fontSize: 11, color: '#86868b', marginTop: 2 },
  pTitle: { fontSize: 22, fontWeight: 500, letterSpacing: '-0.03em', marginTop: 4, marginBottom: 12 },
  pHero: { display: 'block', width: '100%', aspectRatio: '16 / 8', objectFit: 'cover', borderRadius: 8 },
  pGrid: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginTop: 10 },
  pThumb: { aspectRatio: '4 / 3', borderRadius: 6, background: 'linear-gradient(135deg, #e5e5ea, #d1d1d6)' },
  pFooter: { marginTop: 24, paddingTop: 14, borderTop: '1px solid #e5e5ea', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' },

  where: { display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 720, width: '100%', margin: '0 auto' },
  whereRow: { display: 'flex', alignItems: 'baseline', gap: 10, padding: '10px 12px', borderRadius: 'var(--r-inner)', textDecoration: 'none' },
}
