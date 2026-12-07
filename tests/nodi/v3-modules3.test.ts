// Nodi executa o 3.0 (passo 2 do estudo do assistente): nomes do usuário →
// valores da rota, intents assinadas por ação e a proposta do copiloto com o
// custo das tabelas do próprio módulo.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { actionTools } from '@/lib/nodi/v2/tools/action-tools'
import { readTools } from '@/lib/nodi/v2/tools/read-tools'
import type { ToolContext } from '@/lib/nodi/v2/tools/registry'
import {
  intentSourceUrl, signIntent, verifyIntent,
  type Render3Intent, type RenderIntent, type Upscale3Intent,
} from '@/lib/nodi/v3/intents'
import { render3Catalog, resolveRender3Engine, resolveRender3Light, resolveUpscale3Factor } from '@/lib/nodi/v3/modules3'
import { RENDER3_ENGINES, render3Nodes } from '@/lib/render3/config'
import { NODI_V2_SYSTEM_PROMPT } from '@/lib/nodi/v2/system-prompt'
import { UPSCALE3_NODES } from '@/lib/upscale3/config'

vi.mock('@/lib/workspaces/balance', () => ({ getPayerBalance: async () => ({ totalBalance: 500 }) }))
vi.mock('@/lib/nodi/v2/images', () => ({ resolveGenerationImages: async () => ({
  label: 'Renderizar', status: 'completed', engine: 'mai27flash',
  inputUrl: 'https://test.supabase.co/print', outputUrl: 'https://test.supabase.co/resultado',
}) }))
vi.mock('@/lib/nodi/v2/uploads', () => ({ resolveUploadImages: async () => ({
  label: 'Print enviado', status: null, engine: null, inputUrl: 'https://test.supabase.co/signed', outputUrl: null,
}) }))
afterEach(() => vi.unstubAllEnvs())

const RENDER_ID = '00000000-0000-4000-8000-000000000001'
const proporAcao = actionTools.find(t => t.name === 'propor_acao')!

function ctxWith(caps: Record<string, boolean>, attachment?: { kind: string; id: string }): ToolContext {
  vi.stubEnv('NODI_ACTION_SECRET', 'test-modules3-secret')
  return {
    supabase: {}, admin: {}, userId: 'owner', scratch: {},
    request: { attachment, nodi: { route: '/app' } },
    capabilities: { v2: true, actions: true, ...caps },
  } as unknown as ToolContext
}

describe('nomes do usuário → valores das rotas 3.0', () => {
  it('motor 3.0 pelo id ou pelo nome; "quasar" sozinho segue clássico', () => {
    expect(resolveRender3Engine('rigel')).toBe('rigel')
    expect(resolveRender3Engine('Rigel 3.0')).toBe('rigel')
    expect(resolveRender3Engine('Sirius 3.0')).toBe('sirius')
    expect(resolveRender3Engine('antares')).toBe('antares')
    expect(resolveRender3Engine('Quasar 3.0')).toBe('altair')
    expect(resolveRender3Engine('quasar3')).toBe('altair')
    expect(resolveRender3Engine('quasar')).toBeNull()
    expect(resolveRender3Engine('vega')).toBeNull()
    expect(resolveRender3Engine(undefined)).toBeNull()
  })

  it('luz: vazio = a do print; apelidos comuns; o resto é recusado', () => {
    expect(resolveRender3Light(undefined)).toBe('original')
    expect(resolveRender3Light('Entardecer')).toBe('entardecer')
    expect(resolveRender3Light('pôr do sol')).toBe('entardecer')
    expect(resolveRender3Light('noturna')).toBe('noite')
    expect(resolveRender3Light('neon')).toBeNull()
  })

  it('escala: vazio = 2×; só 2× ou 4×', () => {
    expect(resolveUpscale3Factor(undefined)).toBe(2)
    expect(resolveUpscale3Factor('4x')).toBe(4)
    expect(resolveUpscale3Factor('4×')).toBe(4)
    expect(resolveUpscale3Factor('2')).toBe(2)
    expect(resolveUpscale3Factor(4)).toBe(4)
    expect(resolveUpscale3Factor('3x')).toBeNull()
  })
})

describe('intents do 3.0', () => {
  it('render3 e upscale3 fazem o roundtrip e dizem a imagem de partida', () => {
    vi.stubEnv('NODI_ACTION_SECRET', 'test-modules3-secret')
    const r3 = verifyIntent(signIntent({
      userId: 'u', action: 'render3', cost: 20,
      params: { sourceUrl: 'https://test.supabase.co/p', engine: 'rigel', projectType: 'interior', light: 'original' },
    }), 'u') as Render3Intent
    expect(r3.action).toBe('render3')
    expect(r3.params.engine).toBe('rigel')
    expect(intentSourceUrl(r3)).toBe('https://test.supabase.co/p')

    const up = verifyIntent(signIntent({
      userId: 'u', action: 'upscale3', cost: 10, params: { sourceUrl: 'https://test.supabase.co/r', factor: 4 },
    }), 'u') as Upscale3Intent
    expect(up.params.factor).toBe(4)
    expect(intentSourceUrl(up)).toBe('https://test.supabase.co/r')
  })

  it('assinatura válida não salva parâmetro fora do formato da ação', () => {
    vi.stubEnv('NODI_ACTION_SECRET', 'test-modules3-secret')
    const badEngine = signIntent({
      userId: 'u', action: 'render3', cost: 20,
      params: { sourceUrl: 'https://test.supabase.co/p', engine: 'vega' as never, projectType: 'interior', light: 'original' },
    })
    const badFactor = signIntent({
      userId: 'u', action: 'upscale3', cost: 10, params: { sourceUrl: 'https://test.supabase.co/r', factor: 3 as never },
    })
    const badAction = signIntent({ userId: 'u', action: 'apagar' as never, cost: 0, params: { sourceUrl: 'x' } } as never)
    expect(verifyIntent(badEngine, 'u')).toBeNull()
    expect(verifyIntent(badFactor, 'u')).toBeNull()
    expect(verifyIntent(badAction, 'u')).toBeNull()
  })
})

describe('propor_acao com o Renderizar 3.0', () => {
  it('vira execução render3 com o custo do 3.0, partindo do PRINT da geração', async () => {
    const ctx = ctxWith({ execute: true, render3: true }, { kind: 'render', id: RENDER_ID })
    const result = await proporAcao.handler({
      tipo: 'start_generation', rotulo: 'Gerar', module_id: 'renderizar', projeto: 'exterior',
      settings: { engine: 'Rigel 3.0', luz: 'entardecer' }, prompt: 'Céu limpo, gramado aparado.',
    }, ctx)
    const proposal = result.artifact!.proposals![0]
    const cost = render3Nodes('rigel')
    expect(proposal.label).toBe(`Gerar por ${cost} nodes`)
    expect(proposal.preflight?.engine).toBe('Rigel 3.0')
    expect(proposal.preflight?.estimatedNodes).toBe(cost)
    expect(proposal.executable).toBe(true)
    const intent = verifyIntent(proposal.intentToken!, 'owner') as Render3Intent
    expect(intent.action).toBe('render3')
    expect(intent.cost).toBe(cost)
    expect(intent.params).toMatchObject({
      sourceUrl: 'https://test.supabase.co/print', engine: 'rigel', projectType: 'exterior', light: 'entardecer',
    })
    expect(intent.params.sceneText).toContain('Céu limpo')
  })

  it('conta sem o 3.0 liberado recebe erro, não proposta', async () => {
    const ctx = ctxWith({ execute: true, render3: false }, { kind: 'render', id: RENDER_ID })
    const result = await proporAcao.handler({
      tipo: 'start_generation', rotulo: 'Gerar', module_id: 'renderizar', projeto: 'interior',
      settings: { engine: 'sirius' },
    }, ctx)
    expect(result.artifact).toBeUndefined()
    expect(JSON.stringify(result.output)).toContain('Renderizar 3.0')
  })

  it('luz inválida volta para o modelo corrigir', async () => {
    const ctx = ctxWith({ execute: true, render3: true }, { kind: 'render', id: RENDER_ID })
    const result = await proporAcao.handler({
      tipo: 'start_generation', rotulo: 'Gerar', module_id: 'renderizar', projeto: 'interior',
      settings: { engine: 'antares', luz: 'neon' },
    }, ctx)
    expect(result.artifact).toBeUndefined()
    expect(JSON.stringify(result.output)).toContain('luz inválida')
  })

  it('sem execução direta: pré-voo com o custo do 3.0, mas sem intent', async () => {
    const ctx = ctxWith({ execute: false, render3: true }, { kind: 'render', id: RENDER_ID })
    const result = await proporAcao.handler({
      tipo: 'start_generation', rotulo: 'Gerar', module_id: 'renderizar', projeto: 'interior',
      settings: { engine: 'altair' },
    }, ctx)
    const proposal = result.artifact!.proposals![0]
    expect(proposal.preflight?.estimatedNodes).toBe(render3Nodes('altair'))
    expect(proposal.executable).toBeUndefined()
    expect(proposal.intentToken).toBeUndefined()
  })

  it('motor clássico continua no Renderizar clássico', async () => {
    const ctx = ctxWith({ execute: true, render3: true }, { kind: 'render', id: RENDER_ID })
    const result = await proporAcao.handler({
      tipo: 'start_generation', rotulo: 'Gerar', module_id: 'renderizar', projeto: 'interior',
      settings: { engine: 'quasar', resolution: '2k' },
    }, ctx)
    const intent = verifyIntent(result.artifact!.proposals![0].intentToken!, 'owner') as RenderIntent
    expect(intent.action).toBe('render')
    expect(intent.params.engine).toBe('quasar')
  })
})

describe('propor_acao com o Ampliar 3.0', () => {
  it('amplia o RESULTADO da geração, sem pedir projeto, pelo preço único', async () => {
    const ctx = ctxWith({ execute: true, upscale3: true })
    const result = await proporAcao.handler({
      tipo: 'start_generation', rotulo: 'Ampliar', module_id: 'ampliar',
      source_kind: 'render', source_id: RENDER_ID, settings: { escala: '4×' },
    }, ctx)
    const proposal = result.artifact!.proposals![0]
    expect(proposal.label).toBe(`Ampliar 4x por ${UPSCALE3_NODES} nodes`)
    expect(proposal.settings?.escala).toBe('4x')
    const intent = verifyIntent(proposal.intentToken!, 'owner') as Upscale3Intent
    expect(intent.action).toBe('upscale3')
    expect(intent.cost).toBe(UPSCALE3_NODES)
    expect(intent.params).toEqual({ sourceUrl: 'https://test.supabase.co/resultado', factor: 4 })
  })

  it('imagem anexada ao chat também amplia', async () => {
    const ctx = ctxWith({ execute: true, upscale3: true }, { kind: 'upload', id: 'sealed' })
    const result = await proporAcao.handler({
      tipo: 'start_generation', rotulo: 'Ampliar', module_id: 'ampliar', settings: {},
    }, ctx)
    const proposal = result.artifact!.proposals![0]
    expect(proposal.preflight?.imageLabel).toBe('Imagem enviada')
    const intent = verifyIntent(proposal.intentToken!, 'owner') as Upscale3Intent
    expect(intent.params).toEqual({ sourceUrl: 'https://test.supabase.co/signed', factor: 2 })
  })

  it('escala fora de 2× ou 4× volta como erro', async () => {
    const ctx = ctxWith({ execute: true, upscale3: true })
    const result = await proporAcao.handler({
      tipo: 'start_generation', rotulo: 'Ampliar', module_id: 'ampliar',
      source_kind: 'render', source_id: RENDER_ID, settings: { escala: '3x' },
    }, ctx)
    expect(result.artifact).toBeUndefined()
    expect(JSON.stringify(result.output)).toContain('2x ou 4x')
  })

  it('sem o Ampliar 3.0, nada muda: sem custo estimado e sem execução', async () => {
    const ctx = ctxWith({ execute: true, upscale3: false })
    const result = await proporAcao.handler({
      tipo: 'start_generation', rotulo: 'Ampliar', module_id: 'ampliar',
      source_kind: 'render', source_id: RENDER_ID, settings: { escala: '4x' },
    }, ctx)
    const proposal = result.artifact!.proposals![0]
    expect(proposal.preflight?.estimatedNodes).toBeNull()
    expect(proposal.executable).toBeUndefined()
  })
})

describe('consultar_engines', () => {
  const tool = readTools.find(t => t.name === 'consultar_engines')!

  it('mostra o 3.0 só para quem tem acesso', async () => {
    const open = await tool.handler({}, ctxWith({ render3: true, upscale3: true }))
    const out = open.output as Record<string, unknown>
    expect(out.renderizar_3).toBeDefined()
    expect(out.ampliar_3).toBeDefined()
    expect(out.imagem_classico).toBeDefined()
    expect(JSON.stringify(out.renderizar_3)).toContain('Quasar 3.0')

    const closed = await tool.handler({}, ctxWith({}))
    const out2 = closed.output as Record<string, unknown>
    expect(out2.renderizar_3).toBeUndefined()
    expect(out2.ampliar_3).toBeUndefined()
    expect(out2.imagem).toBeDefined()
  })

  it('quantas imagens o clique entrega vem do catálogo, não do texto do prompt', () => {
    // O prompt dizia "o Rigel entrega 2 opções" depois de o Rigel passar a 1 (#370).
    expect(NODI_V2_SYSTEM_PROMPT).not.toMatch(/Rigel entrega/)
    expect(NODI_V2_SYSTEM_PROMPT).toContain('opcoes_por_clique')
    for (const m of render3Catalog().motores) {
      expect(m.opcoes_por_clique).toBe(RENDER3_ENGINES[m.id].variants.length)
    }
    expect(render3Catalog().motores.find(m => m.id === 'rigel')?.opcoes_por_clique).toBe(1)
  })
})
