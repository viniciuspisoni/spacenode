// Emails da SpaceNode no layout do 3.0 (lib/email/layout.ts).
//
// 1. Os templates do Supabase Auth em supabase/templates/ são snapshots de
//    lib/email/auth-templates.ts: se alguém muda o layout e esquece de regerar,
//    este teste falha. Regerar: npx vitest run tests/email-templates.test.ts -u
// 2. Prévia com dados de exemplo (não vai pro repo):
//    EMAIL_PREVIEW_DIR=<pasta> npx vitest run tests/email-templates.test.ts
//    grava um HTML por email e um index.html com todos lado a lado.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AUTH_TEMPLATES, buildAuthTemplate } from '@/lib/email/auth-templates'
import { buildInviteEmail } from '@/lib/email/send-invite-email'

describe('templates do Supabase Auth', () => {
  for (const t of AUTH_TEMPLATES) {
    it(`${t.file} está em dia com o layout`, async () => {
      await expect(buildAuthTemplate(t)).toMatchFileSnapshot(`../supabase/templates/${t.file}`)
    })
  }

  it('cada template usa as variáveis do Supabase que promete', () => {
    const uses: Record<string, string[]> = {
      'confirm-signup.html':   ['{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=email'],
      'magic-link.html':       ['{{ .ConfirmationURL }}'],
      'reset-password.html':   ['{{ .ConfirmationURL }}'],
      'change-email.html':     ['{{ .ConfirmationURL }}', '{{ .NewEmail }}'],
      'invite-user.html':      ['{{ .ConfirmationURL }}'],
      'reauthentication.html': ['{{ .Token }}'],
    }
    expect(AUTH_TEMPLATES.map((t) => t.file).sort()).toEqual(Object.keys(uses).sort())
    for (const t of AUTH_TEMPLATES) {
      const html = buildAuthTemplate(t)
      for (const v of uses[t.file]) expect(html, t.file).toContain(v)
    }
  })

  it('o comentário do arquivo não leva {{ }} (o Go template avaliaria lá dentro)', () => {
    for (const t of AUTH_TEMPLATES) {
      const comment = buildAuthTemplate(t).match(/<!--[\s\S]*?-->/)?.[0] ?? ''
      expect(comment, t.file).not.toContain('{{')
    }
  })

  it('segue as regras de email do layout', () => {
    for (const t of AUTH_TEMPLATES) {
      const html = buildAuthTemplate(t)
      // html/template do Supabase apaga comentários: nada de condicional do Outlook.
      expect(html, t.file).not.toContain('<!--[if')
      // Cor em hex: rgba some em parte dos clientes.
      expect(html, t.file).not.toMatch(/rgba?\(/)
      expect(html, t.file).toContain('https://spacenode.app/brand/spacenode-logo-horizontal.png')
      expect(html, t.file).toContain('contato@spacenode.app')
    }
  })
})

describe('convite de equipe (Resend)', () => {
  it('escapa o nome da equipe e mantém o assunto em texto puro', () => {
    const { subject, html } = buildInviteEmail({
      inviteUrl: 'https://spacenode.app/convite/abc?x=1&y=2',
      workspaceName: 'Estúdio <b>Ana</b> & Co',
      role: 'admin',
    })
    expect(subject).toBe('Convite para Estúdio <b>Ana</b> & Co na SpaceNode')
    expect(html).toContain('Estúdio &lt;b&gt;Ana&lt;/b&gt; &amp; Co')
    expect(html).not.toContain('<b>Ana</b>')
    expect(html).toContain('href="https://spacenode.app/convite/abc?x=1&amp;y=2"')
    expect(html).toContain('administrador')
  })
})

// ── Prévia com dados de exemplo ─────────────────────────────────────────────
const previewDir = process.env.EMAIL_PREVIEW_DIR
describe.runIf(Boolean(previewDir))('prévia', () => {
  it('grava os emails com dados de exemplo', () => {
    const dir = previewDir as string
    mkdirSync(dir, { recursive: true })
    const sample: Record<string, string> = {
      '{{ .SiteURL }}': 'https://spacenode.app',
      '{{ .TokenHash }}': 'pkce_3f9a2c71e4b8d05a6c1f',
      '{{ .ConfirmationURL }}': 'https://spacenode.app/auth/v1/verify?token=pkce_3f9a2c71e4b8&amp;type=magiclink',
      '{{ .NewEmail }}': 'novo@escritorio.com.br',
      '{{ .Token }}': '482913',
    }
    const files: { name: string; title: string }[] = []
    for (const t of AUTH_TEMPLATES) {
      let html = buildAuthTemplate(t)
      for (const [k, v] of Object.entries(sample)) html = html.split(k).join(v)
      writeFileSync(join(dir, t.file), html)
      files.push({ name: t.file, title: t.content.subject })
    }
    const invite = buildInviteEmail({
      inviteUrl: 'https://spacenode.app/app/equipe/convite?token=3f9a2c71e4b8',
      workspaceName: 'Estúdio Linha',
      role: 'member',
    })
    writeFileSync(join(dir, 'invite-workspace.html'), invite.html)
    files.push({ name: 'invite-workspace.html', title: invite.subject })

    const cards = files.map((f) => `<figure><figcaption>${f.title}<small>${f.name}</small></figcaption><iframe src="${f.name}" loading="lazy"></iframe></figure>`).join('\n')
    writeFileSync(join(dir, 'index.html'), `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Emails SpaceNode 3.0</title>
<style>body{margin:0;padding:32px;background:#111;color:#ddd;font:14px system-ui}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(420px,1fr));gap:24px}figure{margin:0}figcaption{margin:0 0 8px;font-weight:600}figcaption small{display:block;font-weight:400;color:#888}iframe{width:100%;height:820px;border:1px solid #333;border-radius:8px;background:#000}</style>
</head><body><main>${cards}</main></body></html>`)
  })
})
