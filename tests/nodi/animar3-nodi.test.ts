// Nodi no Animar 3.0: nomes do usuário → valores da tela, custo do motor 3.0
// na proposta e, ao confirmar, o Animar aberto preenchido (sem gerar no chat).

import { afterEach, describe, expect, it, vi } from 'vitest'
import { actionTools } from '@/lib/nodi/v2/tools/action-tools'
import { readTools } from '@/lib/nodi/v2/tools/read-tools'
import type { ToolContext } from '@/lib/nodi/v2/tools/registry'
import {
  resolveAnimar3Duration, resolveAnimar3Engine, resolveAnimar3Format, resolveAnimar3Settings, resolveAnimar3Take,
} from '@/lib/nodi/v3/modules3'
import { animar3EngineViews, animar3Nodes } from '@/lib/animar3/engines'
import { actionDestination } from '@/components/nodi/actions-bus'
import { readAnimar3Handoff } from '@/app/app/animar-3/useAnimar3'
import type { SupervisedAction } from '@/lib/nodi/v2/types'

vi.mock('@/lib/workspaces/balance', () => ({ getPayerBalance: async () => ({ totalBalance: 500 }) }))
vi.mock('@/lib/nodi/v2/images', () => ({ resolveGenerationImages: async () => ({
  label: 'Renderizar', status: 'completed', engine: 'mai27flash',
  inputUrl: 'https://test.supabase.co/print', outputUrl: 'https://test.supabase.co/resultado.jpg',
}) }))
vi.mock('@/lib/nodi/v2/uploads', () => ({ resolveUploadImages: async () => ({
  label: 'Print enviado', status: null, engine: null, inputUrl: 'https://test.supabase.co/signed.jpg', outputUrl: null,
}) }))
afterEach(() => vi.unstubAllEnvs())

const RENDER_ID = '00000000-0000-4000-8000-000000000001'
const proporAcao = actionTools.find(t => t.name === 'propor_acao')!

function ctxWith(
  caps: Record<string, boolean>,
  attachment?: { kind: string; id: string },
  lastSettings?: Record<string, string>,
): ToolContext {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://test.supabase.co')
  return {
    supabase: {}, admin: {}, userId: 'owner', scratch: lastSettings ? { lastSettings } : {},
    request: { attachment, nodi: { route: '/app' } },
    capabilities: { v2: true, actions: true, execute: true, ...caps },
  } as unknown as ToolContext
}

describe('nomes do usuário → valores do Animar 3.0', () => {
  it('motor pelo id ou pelo nome', () => {
    expect(resolveAnimar3Engine('Polaris 3.0')).toBe('polaris')
    expect(resolveAnimar3Engine('capella')).toBe('capella')
    expect(resolveAnimar3Engine('Capella 3')).toBe('capella')
    expect(resolveAnimar3Engine('kling')).toBeNull()
    expect(resolveAnimar3Engine(undefined)).toBeNull()
  })

  it('duração: vazio = 5 s; só 5 ou 10', () => {
    expect(resolveAnimar3Duration(undefined)).toBe('5')
    expect(resolveAnimar3Duration('10s')).toBe('10')
    expect(resolveAnimar3Duration('10 segundos')).toBe('10')
    expect(resolveAnimar3Duration('8')).toBeNull()
  })

  it('movimento e formato pelo nome da tela ou apelido', () => {
    expect(resolveAnimar3Take('Câmera fixa')).toBe('fixa')
    expect(resolveAnimar3Take('dolly in')).toBe('aproximar')
    expect(resolveAnimar3Take('voo')).toBeNull()
    expect(resolveAnimar3Format('vertical')).toBe('9:16')
    expect(resolveAnimar3Format('16:9')).toBe('16:9')
    expect(resolveAnimar3Format('quadrado')).toBeNull()
  })

  it('padrão da tela; o que o motor não faz troca para o outro, com o motivo', () => {
    const plain = resolveAnimar3Settings({})
    expect(plain).toEqual({ ok: true, value: { engine: 'polaris', duration: '5', take: null, format: null, switched: null } })
    const fixa = resolveAnimar3Settings({ motor: 'polaris', movimento: 'fixa' })
    expect(fixa.ok && fixa.value.engine).toBe('capella')
    expect(fixa.ok && fixa.value.switched).toMatch(/Polaris 3\.0 não faz câmera fixa/)
    expect(resolveAnimar3Settings({ motor: 'kling' }).ok).toBe(false)
    expect(resolveAnimar3Settings({ duracao: '7' }).ok).toBe(false)
  })
})

describe('propor_acao com o Animar 3.0', () => {
  it('pré-voo com o custo do motor e a geração no deep link; nada executa no chat', async () => {
    const ctx = ctxWith({ animar3: true }, { kind: 'render', id: RENDER_ID })
    const result = await proporAcao.handler({
      tipo: 'start_generation', rotulo: 'Animar', module_id: 'animar',
      settings: { motor: 'Capella 3.0', duracao: '10', movimento: 'deslizar', formato: 'vertical' },
      prompt: 'Folhas mexendo devagar.',
    }, ctx)
    const proposal = result.artifact!.proposals![0]
    const cost = animar3Nodes('capella', '10')
    expect(proposal.preflight?.estimatedNodes).toBe(cost)
    expect(proposal.preflight?.engine).toBe('Capella 3.0')
    expect(proposal.label).toBe(`Preparar vídeo de 10 s · ${cost} nodes`)
    expect(proposal.settings).toEqual({ motor: 'capella', duracao: '10', movimento: 'deslizar', formato: '9:16' })
    expect(proposal.prompt).toBe('Folhas mexendo devagar.')
    expect(proposal.executable).toBeUndefined()
    expect(proposal.intentToken).toBeUndefined()
    // anima o RESULTADO da geração, não o print
    expect(proposal.href).toBe(`/app/video?source=${encodeURIComponent('https://test.supabase.co/resultado.jpg')}`)
    expect(proposal.preflight?.imageLabel).toBe('Renderizar existente')
    expect(result.output).toMatchObject({ execucao_direta: false, motor: 'Capella 3.0', custo_estimado: cost })
  })

  it('sem motor nem duração, o padrão da tela; o motor de um render anterior não vira motor de vídeo', async () => {
    const ctx = ctxWith({ animar3: true }, undefined, { engine: 'rigel', luz: 'dia' })
    const result = await proporAcao.handler({ tipo: 'start_generation', rotulo: 'Animar', module_id: 'animar' }, ctx)
    const proposal = result.artifact!.proposals![0]
    expect(proposal.settings).toMatchObject({ motor: 'polaris', duracao: '5' })
    expect(proposal.preflight?.estimatedNodes).toBe(animar3Nodes('polaris', '5'))
    expect(proposal.href).toBeUndefined()
    expect(proposal.preflight?.risks.join(' ')).toMatch(/Nenhuma imagem de partida/)
  })

  it('câmera fixa pedida no Polaris vai para o Capella e o modelo fica sabendo', async () => {
    const ctx = ctxWith({ animar3: true })
    const result = await proporAcao.handler({
      tipo: 'start_generation', rotulo: 'Animar', module_id: 'animar', settings: { motor: 'polaris', movimento: 'fixa' },
    }, ctx)
    expect(result.artifact!.proposals![0].settings?.motor).toBe('capella')
    expect(JSON.stringify(result.output)).toContain('não faz câmera fixa')
  })

  it('motor que não existe no 3.0 volta como erro para o modelo corrigir', async () => {
    const ctx = ctxWith({ animar3: true })
    const result = await proporAcao.handler({
      tipo: 'start_generation', rotulo: 'Animar', module_id: 'animar', settings: { engine: 'kling' },
    }, ctx)
    expect(result.artifact).toBeUndefined()
    expect(JSON.stringify(result.output)).toContain('polaris|capella')
  })

  it('imagem anexada ao chat vai no deep link', async () => {
    const ctx = ctxWith({ animar3: true }, { kind: 'upload', id: 'tok' })
    const result = await proporAcao.handler({ tipo: 'start_generation', rotulo: 'Animar', module_id: 'animar' }, ctx)
    const proposal = result.artifact!.proposals![0]
    expect(proposal.href).toBe(`/app/video?source=${encodeURIComponent('https://test.supabase.co/signed.jpg')}`)
    expect(proposal.preflight?.imageLabel).toBe('Imagem enviada')
  })

  it('sem o Animar 3.0, nada muda: sem preço do 3.0 e sem deep link', async () => {
    const ctx = ctxWith({ animar3: false }, { kind: 'render', id: RENDER_ID })
    const result = await proporAcao.handler({
      tipo: 'start_generation', rotulo: 'Animar', module_id: 'animar', settings: { motor: 'polaris' },
    }, ctx)
    const proposal = result.artifact!.proposals![0]
    expect(proposal.preflight?.estimatedNodes).toBeNull()
    expect(proposal.href).toBeUndefined()
  })
})

describe('consultar_engines', () => {
  const tool = readTools.find(t => t.name === 'consultar_engines')!

  it('o Animar 3.0 aparece só para quem tem acesso, e o vídeo antigo vira clássico', async () => {
    const open = (await tool.handler({}, ctxWith({ animar3: true }))).output as Record<string, unknown>
    expect(JSON.stringify(open.animar_3)).toContain('Polaris 3.0')
    expect(JSON.stringify(open.animar_3)).toContain(`"10":${animar3Nodes('capella', '10')}`)
    expect(JSON.stringify(open.animar_3)).not.toMatch(/kling|minimax|fal\.ai|fal-ai|\/v4\//i)
    expect(open.video_classico).toBeDefined()
    expect(open.video).toBeUndefined()

    const closed = (await tool.handler({}, ctxWith({}))).output as Record<string, unknown>
    expect(closed.animar_3).toBeUndefined()
    expect(closed.video).toBeDefined()
  })
})

describe('confirmar no painel', () => {
  const base: SupervisedAction = { id: 'a', type: 'start_generation', label: 'x', moduleId: 'animar' }

  it('deep link do próprio módulo vale; outro destino cai na rota do módulo', () => {
    expect(actionDestination({ ...base, href: '/app/video?source=abc' })).toBe('/app/video?source=abc')
    expect(actionDestination({ ...base, href: 'https://fora.com/app/video?x' })).toBe('/app/video')
    expect(actionDestination({ ...base, href: '/app/billing?x' })).toBe('/app/video')
    expect(actionDestination(base)).toBe('/app/video')
  })

  it('a tela aceita só valores dela; o ajuste vai até 200 caracteres', () => {
    const engines = animar3EngineViews()
    expect(readAnimar3Handoff(engines, { motor: 'capella', duracao: '10', movimento: 'fixa', formato: '9:16' }, ' Só a água. '))
      .toEqual({ engine: 'capella', duration: '10', take: 'fixa', format: '9:16', note: 'Só a água.' })
    expect(readAnimar3Handoff(engines, { motor: 'kling', duracao: '7', movimento: 'voo', formato: '1:1' }, undefined)).toEqual({})
    expect(readAnimar3Handoff(engines, undefined, 'x'.repeat(300)).note).toHaveLength(200)
  })
})
