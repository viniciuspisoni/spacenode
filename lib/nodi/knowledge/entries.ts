// ── Base de conhecimento do Nodi — conteúdo ──────────────────────────────────
//
// UMA entrada por assunto. Regra do produto: nenhuma resposta fixa espalhada
// por componente — dúvida recorrente entra AQUI (e o painel, o FAQ e o
// provedor de IA passam a usá-la). Como escrever/atualizar: docs/NODI.md.
//
// Princípios (herdados do manual da marca):
//   · voz de arquiteto sênior: direto, específico, sem entusiasmo vazio;
//   · números SEMPRE importados da fonte de verdade (lib/plans, lib/engines,
//     lib/video/models, lib/extra-nodes, lib/support) — nunca digitados aqui;
//   · quando o valor não é importável (ex.: nodes de cortesia do cadastro,
//     que é DEFAULT de coluna no banco), a resposta fica qualitativa;
//   · nada de promessa que o produto não cumpre; nada de jargão de IA.
//
// Este módulo roda no SERVIDOR (rotas /api/nodi/*). O painel só recebe os
// títulos (sugestões/FAQ) e pede a resposta por id.

import { ANNUAL_BILLING_ENABLED, ANNUAL_DISCOUNT_PERCENT, SELLABLE_PLANS } from '@/lib/plans'
import { EXTRA_NODE_PACKS } from '@/lib/extra-nodes'
import {
  EXTRA_NODES_VALIDITY_COPY,
  NODES_GRACE_COPY,
  NODES_LEGACY_GRACE_COPY,
  NODES_ROLLOVER_COPY,
  NODES_RULE_EFFECTIVE_SHORT,
} from '@/lib/billing/nodes'
import { ENGINES, ENGINE_ORDER } from '@/lib/engines'
import { RENDER3_DEFAULT_ENGINE, RENDER3_ENGINES, render3EngineOrder } from '@/lib/render3/config'
import { regulusFlagOn, render3FlagOn } from '@/lib/render3/access'
import { UPSCALE3_NODES } from '@/lib/upscale3/config'
import { upscale3FlagOn } from '@/lib/upscale3/access'
import { UPSCALE3_MAX_INPUT_SIDE, UPSCALE3_MAX_OUTPUT_SIDE } from '@/lib/upscale3/scale'
import { editV4UiEnabled } from '@/lib/edit-v4/flags'
import { getEnabledModules } from '@/lib/nav/modules-config'
import { listAvailableVideoModels } from '@/lib/video/models'
import { animar3FlagOn } from '@/lib/animar3/access'
import { ANIMAR3_ENGINES, ANIMAR3_ENGINE_ORDER, animar3Nodes } from '@/lib/animar3/engines'
import { TAKES, type TakeId } from '@/lib/video/direction/takes'
import { SUPPORT_EMAIL, SUPPORT_PHONE_DISPLAY, supportWhatsAppUrl } from '@/lib/support'
import type { NodiAction } from '../types'

export interface KBEntry {
  id: string
  /** Pergunta como aparece no FAQ/sugestão. */
  title: string
  /** Palavras e frases (serão normalizadas) que puxam esta entrada. */
  keywords: string[]
  /** Padrões fortes testados contra a pergunta normalizada (sem acento). */
  patterns?: RegExp[]
  /** moduleIds (lib/nodi/context) onde a entrada ganha boost e vira sugestão. */
  modules?: string[]
  /** Aparece na lista de dúvidas frequentes do painel. */
  faq?: boolean
  /** Candidata a chip de sugestão rápida. */
  suggest?: boolean
  build: () => { text: string; actions?: NodiAction[] }
}

const brl = (v: number) => `R$ ${v.toLocaleString('pt-BR')}`

// Perguntas de propósito sobre uma ferramenta, nas formas reais de perguntar:
// "pra que serve o X", "o que é/faz o X", "como funciona o X", "X serve pra quê".
// (Gap real visto em produção de teste: "pra que serve o finalizar?" não casava.)
const aboutTool = (word: string): RegExp[] => [
  new RegExp(`(pra|para|o) que (serve|e|faz|seria)[a-z ]*${word}`),
  new RegExp(`como (funciona|uso|usar)[a-z ]*${word}`),
  new RegExp(`${word}[a-z ]*(serve|funciona) (pra|para)`),
]

// ── Renderizar: 3.0 (padrão) e clássico ─────────────────────────────────────
// Com RENDER3_ENABLED=1 (lib/render3/access) o Renderizar 3.0 é a tela padrão:
// custo, motor, resolução e "como renderizo" falam dele e citam o clássico
// como o link "Motores clássicos". Sem a chave, as respostas de antes.
// Motores do 3.0: só nome e preço, sem "melhor para X" — o seletor da tela e a
// LP do 3.0 também não descrevem, para não direcionar a escolha (dono, 02/12).
const listPt = (items: string[]) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}`
const render3Engines = () => render3EngineOrder(regulusFlagOn()).map(id => ({
  name: RENDER3_ENGINES[id].name,
  nodes: RENDER3_ENGINES[id].nodes,
  /** Nodes em 4K; nulo = o motor só gera em 2K. */
  uhdNodes: RENDER3_ENGINES[id].uhd?.nodes ?? null,
  isDefault: id === RENDER3_DEFAULT_ENGINE,
}))
/** "Antares 3.0, Quasar 3.0 e Vega 3.0": os motores do 3.0 com saída em 4K. */
const render3UhdNames = () => listPt(render3Engines().filter(e => e.uhdNodes).map(e => e.name))
const classicCostRows = () => ENGINE_ORDER.map(id => {
  const e = ENGINES[id]
  const parts = e.resolutions.map(r => `${r.toUpperCase()} = ${e.nodes[r]} nodes`)
  return `${e.name} (${e.tagline.toLowerCase()}): ${parts.join(' · ')}`
})
/** "o Vega clássico, Pulsar e o Quasar clássico": o Vega 3.0 e o Quasar 3.0 têm o mesmo nome. */
const classicNames = () => listPt(ENGINE_ORDER.map(id => (id === 'quasar' || id === 'vega' ? `o ${ENGINES[id].name} clássico` : ENGINES[id].name)))

// ── Visão geral do atelier ──────────────────────────────────────────────────
// Sai dos módulos habilitados em lib/nav/modules-config (a mesma fonte da
// sidebar e do dashboard): desligar ou ligar um módulo muda a resposta sozinho.
// Módulo sem frase aqui aparece só pelo nome.
const TOOL_BLURB: Record<string, () => string> = {
  renderizar:        () => 'do print do modelo à imagem fotorrealista, preservando geometria e perspectiva',
  editar:            () => editV4UiEnabled()
    ? 'alteração localizada por IA e a pós-produção na mesma tela: cor, luz, máscaras e exportação'
    : 'alteração localizada sem regenerar o resto',
  ampliar:           () => 'mais resolução e nitidez na imagem aprovada',
  animar:            () => 'vídeo de apresentação a partir da imagem',
  finalizar:         () => 'pós-produção e exportação',
  planta_humanizada: () => 'a planta técnica vestida para o cliente',
  blocos_3d:         () => 'da foto de um objeto ao bloco para SketchUp, Archicad e Revit',
}
/** "Blocos 3D (beta, da foto de um objeto…)"; sem frase, "Blocos 3D (beta)". */
const toolLine = (m: { id: string; label: string; beta?: boolean }) => {
  const notes = [m.beta ? 'beta' : '', TOOL_BLURB[m.id]?.() ?? ''].filter(Boolean)
  return notes.length ? `${m.label} (${notes.join(', ')})` : m.label
}

// Animar 3.0 (lib/animar3): com ANIMAR3_ENABLED=1 o menu Animar abre o 3.0 para
// todos, e a ajuda descreve os motores dele (nome, resolução, espera, nodes e
// movimentos, todos importados de lib/animar3/engines). Sem a chave, o clássico.
function animar3PriceRows(): string[] {
  return ANIMAR3_ENGINE_ORDER.map(id => {
    const e = ANIMAR3_ENGINES[id]
    return `• ${e.name} (${e.resolution}): 5 s = ${animar3Nodes(id, '5')} nodes · 10 s = ${animar3Nodes(id, '10')} nodes`
  })
}

/** "aproximar, afastar e deslizar": nomes dos movimentos em minúsculas. */
function takeList(takes: readonly TakeId[], last: 'e' | 'ou' = 'e'): string {
  const names = takes.map(t => TAKES[t].label.toLowerCase())
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} ${last} ${names.at(-1)}` : names.join('')
}

/** Todos os movimentos do Animar 3.0, na ordem dos motores. */
const animar3AllTakes = (): TakeId[] =>
  [...new Set(ANIMAR3_ENGINE_ORDER.flatMap(id => ANIMAR3_ENGINES[id].takes))]

const ACT = {
  planos:    { type: 'navigate', label: 'Ver planos', href: '/app/billing' } as NodiAction,
  historico: { type: 'navigate', label: 'Abrir Histórico', href: '/app/history' } as NodiAction,
  problema:  { type: 'start-problem', label: 'Analisar uma geração' } as NodiAction,
  whatsapp:  { type: 'whatsapp', label: 'Chamar no WhatsApp', href: supportWhatsAppUrl('Olá, vim pelo Nodi e preciso de ajuda.') } as NodiAction,
}

export const KB_ENTRIES: KBEntry[] = [
  // ── Nodes, planos e cobrança ────────────────────────────────────────────────
  {
    id: 'o-que-sao-nodes',
    title: 'O que são nodes e como funciona o consumo?',
    keywords: ['nodes', 'node', 'creditos', 'credito', 'consumo', 'consome', 'custa', 'custo', 'cobranca', 'cobrado', 'debito'],
    patterns: [/o que sao nodes/, /como funciona.*(nodes|consumo)/, /quanto (custa|consome)/],
    faq: true,
    suggest: true,
    build: () => ({
      text:
        'Nodes são a unidade de consumo das gerações — cada ferramenta debita um valor conforme motor, resolução ou duração. ' +
        'O custo exato aparece sempre antes de você confirmar. ' +
        'Se uma geração falha depois do débito, os nodes voltam automaticamente pro saldo. ' +
        NODES_ROLLOVER_COPY + ' ' +
        'Em equipe, o consumo sai da bolsa do dono do workspace.',
      actions: [ACT.planos],
    }),
  },
  {
    id: 'nodes-acumulam',
    title: 'Nodes que sobram no mês acumulam?',
    keywords: ['acumula', 'acumulam', 'acumular', 'sobrou', 'sobram', 'expira', 'expiram', 'validade', 'perco', 'perde', 'zera', 'virada do mes', 'renovacao'],
    patterns: [/nodes.*(acumul|expir|sobr)/, /(perco|perde|zera).*nodes/, /nodes.*(validade|vencem)/],
    modules: ['planos'],
    faq: true,
    build: () => ({
      text:
        NODES_ROLLOVER_COPY + ' ' +
        'Na renovação, os nodes do plano são SOMADOS ao que sobrou — nada é zerado na virada do mês. ' +
        NODES_GRACE_COPY + ' ' +
        NODES_LEGACY_GRACE_COPY + ' ' +
        'Nesse caso, reassinando dentro do prazo, o saldo é preservado por inteiro — e a assinatura nova ' +
        'segue a regra atual. ' +
        EXTRA_NODES_VALIDITY_COPY + ' Os comprados antes de ' + NODES_RULE_EFFECTIVE_SHORT + ' seguem sem validade.',
      actions: [ACT.planos],
    }),
  },
  {
    id: 'custo-renderizar',
    title: 'Quanto custa renderizar?',
    keywords: ['renderizar custo', 'render custo', 'custo renderizar', 'quanto custa renderizar', 'nodes render', 'preco render'],
    patterns: [/quanto custa/, /custo.*(render|vega|pulsar|quasar|rigel|antares|sirius)/],
    modules: ['renderizar', 'spaces'],
    faq: true,
    suggest: true,
    build: () => {
      const classic = classicCostRows().map(r => `• ${r}`).join('\n')
      if (!render3FlagOn()) {
        return { text: 'Custo por imagem, conforme motor e resolução:\n' + classic + '\nO valor aparece no botão antes de confirmar.' }
      }
      return {
        text:
          'No Renderizar 3.0, cada render sai em 2K e o custo depende do motor (alguns também geram em 4K, por mais nodes):\n' +
          render3Engines().map(e => `• ${e.name}: ${e.nodes} nodes${e.isDefault ? ' (o padrão da tela)' : ''}${e.uhdNodes ? ` · em 4K, ${e.uhdNodes} nodes` : ''}`).join('\n') +
          '\nLer o print não gasta nodes, e anexar amostras de material não muda o preço. ' +
          'O valor aparece no botão antes de confirmar; se a geração falhar, os nodes voltam.' +
          '\nNos motores clássicos (link "Motores clássicos" na mesma tela), o custo depende do motor e da resolução:\n' +
          classic,
      }
    },
  },
  {
    id: 'engines-diferenca',
    title: 'Qual motor escolher?',
    keywords: ['vega', 'pulsar', 'quasar', 'rigel', 'antares', 'regulus', 'sirius', 'engine', 'motor', 'motores', 'diferenca', 'qual escolher', 'melhor engine', 'melhor motor'],
    patterns: [/diferen[cs]a entre.*(vega|pulsar|quasar|rigel|antares|regulus|sirius|motor|engine)/, /qual (motor|engine)/, /melhor (motor|engine)/],
    modules: ['renderizar', 'spaces'],
    faq: true,
    suggest: true,
    build: () => render3FlagOn() ? {
      text:
        `No Renderizar 3.0 são ${render3Engines().length} motores, todos em 2K (${render3UhdNames()} também em 4K): ` +
        listPt(render3Engines().map(e => `${e.name} (${e.nodes} nodes${e.isDefault ? ', o padrão da tela' : ''})`)) + '. ' +
        'Cada um interpreta o projeto do seu jeito. Para escolher, renderize o mesmo print em mais de um e fique com o que combina com a sua apresentação. ' +
        `Os motores clássicos (${classicNames()}) seguem a um clique, no link "Motores clássicos" da tela do Renderizar.`,
    } : ({
      text: ENGINE_ORDER
        .map(id => {
          const e = ENGINES[id]
          return `${e.name} — ${e.description}`
        })
        .join('\n') +
        '\nNa dúvida: Vega para entrega final, Pulsar para iterar rápido, Quasar para casos especiais (tipografia, multi-referência).',
    }),
  },
  {
    id: 'resolucao-qual',
    title: 'Qual resolução escolher (HD, 2K ou 4K)?',
    keywords: ['resolucao', 'hd', '2k', '4k', 'qualidade', 'tamanho imagem'],
    patterns: [/qual resolu[cs]ao/, /(2k|4k|hd).*(ou|vs|diferen)/],
    modules: ['renderizar', 'spaces', 'ampliar'],
    build: () => {
      if (!render3FlagOn()) {
        return {
          text:
            '2K resolve a maioria das apresentações e é o padrão. ' +
            '4K é para entrega final ou impressão — custa mais nodes (a tabela de cada motor mostra o valor). ' +
            'Um caminho econômico: iterar em 2K e ampliar a versão aprovada no Ampliar.',
        }
      }
      const with4k = ENGINE_ORDER.filter(id => ENGINES[id].resolutions.includes('4k')).map(id => ENGINES[id].name)
      const uhd = render3Engines().filter(e => e.uhdNodes)
      const only2k = render3Engines().filter(e => !e.uhdNodes).map(e => e.name)
      return {
        text:
          'No Renderizar 3.0 todos os motores entregam em 2K, que resolve a maioria das apresentações. ' +
          (uhd.length
            ? `Para gerar direto em 4K, ${listPt(uhd.map(e => `${e.name} (${e.uhdNodes} nodes)`))} têm a opção em Motor → Qualidade de saída. ` +
              (only2k.length ? `${listPt(only2k)} ficam em 2K. ` : '')
            : '') +
          'Outro caminho para entrega final ou impressão: amplie no Ampliar só a versão aprovada; você paga a resolução maior uma vez, na imagem escolhida. ' +
          (with4k.length
            ? `Os motores clássicos ${listPt(with4k)} também têm 4K (link "Motores clássicos" na tela do Renderizar).`
            : ''),
      }
    },
  },
  {
    id: 'custo-video',
    title: 'Quanto custa animar (vídeo)?',
    keywords: ['video custo', 'animar custo', 'quanto custa video', 'quanto custa animar', 'nodes video'],
    patterns: [/quanto custa/, /custo.*(video|animar)/],
    modules: ['animar'],
    faq: true,
    suggest: true,
    build: () => {
      if (animar3FlagOn()) {
        return {
          text:
            'Custo por vídeo no Animar 3.0, conforme o motor e a duração:\n' + animar3PriceRows().join('\n') +
            '\nO valor exato aparece no botão antes de gerar. Se a geração falhar, os nodes voltam.',
        }
      }
      const models = listAvailableVideoModels()
      const rows = models.map(m => {
        const parts = m.supportedDurations.map(d => `${d}s = ${m.costInNodes[d]} nodes`)
        return `• ${m.label} (${m.tag}): ${parts.join(' · ')}`
      })
      return {
        text:
          'Custo por vídeo, conforme modelo e duração:\n' + rows.join('\n') +
          '\nO valor exato aparece antes de confirmar. Se a geração falhar, os nodes são estornados.',
      }
    },
  },
  {
    id: 'animar-o-que',
    title: 'Para que serve o Animar?',
    keywords: ['animar', 'video', 'animacao', 'movimento', 'apresentacao em video'],
    patterns: [...aboutTool('animar'), ...aboutTool('video')],
    modules: ['animar'],
    faq: true,
    build: () => ({
      text: animar3FlagOn()
        ? 'O Animar transforma um render ou foto do projeto em vídeo curto de apresentação: a câmera anda e a arquitetura fica como está. ' +
          `Você escolhe o movimento (${takeList(animar3AllTakes(), 'ou')}), o formato, a duração e o motor. ` +
          'Também dá para terminar em outra imagem da mesma vista, como do dia para a noite ou do print do SketchUp para o render. ' +
          'O custo em nodes aparece no botão antes de gerar.'
        : 'O Animar transforma uma imagem do seu projeto em vídeo curto de apresentação — movimento de câmera e atmosfera, com a cena preservada. ' +
          'Você parte de um render ou foto, escolhe o tipo de vídeo, o formato e a duração; o custo em nodes aparece antes de confirmar.',
    }),
  },
  {
    id: 'video-modelos',
    title: 'Qual modelo de vídeo escolher?',
    keywords: ['modelo video', 'motor video', 'polaris', 'capella', 'kling', 'veo', 'cinematico', 'rapido video', 'qual modelo'],
    patterns: [/qual (modelo|motor).*(video|animar)/, /(polaris|capella|kling|veo).*(ou|vs|diferen)/],
    modules: ['animar'],
    suggest: true,
    build: () => {
      if (animar3FlagOn()) {
        const [polaris, capella] = ANIMAR3_ENGINE_ORDER.map(id => ANIMAR3_ENGINES[id])
        return {
          text:
            `${polaris.name} é o padrão: entrega em ${polaris.resolution}, fica pronto em ${polaris.wait['5']} (vídeo de 5 s) e faz ${takeList(polaris.takes)}.\n` +
            `${capella.name} entrega em ${capella.resolution} e leva ${capella.wait['5']}. Faz os mesmos movimentos e é o único com câmera fixa (só a natureza se move) e com final em outra imagem.\n` +
            'Se você pedir algo que o motor escolhido não faz, a tela troca para o outro e avisa.',
        }
      }
      const models = listAvailableVideoModels()
      return {
        text: models
          .map(m => `${m.label} (${m.tag}) — ${m.description} Pontos fortes: ${m.strengths.slice(0, 2).join('; ').toLowerCase()}.`)
          .join('\n') +
          '\nPara apresentação a cliente, o Cinemático costuma valer o custo; para estudo de movimento, o Rápido resolve.',
      }
    },
  },
  {
    id: 'animar-limites',
    title: 'Quais durações e formatos o Animar aceita?',
    keywords: ['duracao video', 'formato video', 'proporcao video', 'segundos', 'vertical', 'horizontal', '9 16', '16 9'],
    patterns: [/(dura[cs]ao|formato|propor[cs]ao).*(video|animar)/],
    modules: ['animar'],
    build: () => {
      if (animar3FlagOn()) {
        const engines = ANIMAR3_ENGINE_ORDER.map(id => `${ANIMAR3_ENGINES[id].name} em ${ANIMAR3_ENGINES[id].resolution}`)
        return {
          text:
            'Vídeos de 5 ou 10 s, em 16:9 (horizontal), 9:16 (vertical) ou na proporção da própria imagem. ' +
            `A resolução depende do motor: ${engines.join(', ')}.`,
        }
      }
      const models = listAvailableVideoModels()
      const rows = models.map(m =>
        `• ${m.label}: ${m.supportedDurations.map(d => `${d}s`).join('/')} · formatos ${m.supportedAspectRatios.join(', ')} · ${m.supportedResolutions.join(', ')}`,
      )
      return {
        text:
          rows.join('\n') +
          '\nA proporção da imagem de entrada precisa ficar entre 0.4 e 2.5 — imagens muito panorâmicas ou muito estreitas são recusadas pelo motor.',
      }
    },
  },
  {
    id: 'planos-precos',
    title: 'Quais são os planos e quantos nodes incluem?',
    keywords: ['planos', 'plano', 'preco', 'precos', 'assinatura', 'mensalidade', 'essence', 'starter', 'pro', 'studio', 'office', 'upgrade'],
    patterns: [/quais.*planos/, /pre[cs]o.*(plano|assinatura)/, /quanto custa.*(plano|assinatura|spacenode)/],
    modules: ['planos'],
    faq: true,
    build: () => ({
      text:
        SELLABLE_PLANS.map(p =>
          `• ${p.name}: ${p.nodes.toLocaleString('pt-BR')} nodes/mês — ${brl(p.monthlyPrice)}/mês` +
          (ANNUAL_BILLING_ENABLED ? `; anual de ${brl(p.annualTotal)}, cobrado uma vez por ano (equivalente a ${brl(p.annualMonthlyPrice)}/mês; ${ANNUAL_DISCOUNT_PERCENT}% de desconto)` : ''),
        ).join('\n') +
        '\n' + NODES_ROLLOVER_COPY + ' O que sobra de um mês soma com os nodes do mês seguinte.' +
        '\nO cadastro concede nodes de cortesia para testar com um projeto real. Upgrade e downgrade ficam em Planos — trocar de plano não zera o saldo acumulado.' +
        '\nO plano Office foi aposentado para novas assinaturas — quem já assina mantém todos os benefícios até trocar ou cancelar.',
      actions: [ACT.planos],
    }),
  },
  {
    id: 'nodes-extras',
    title: 'O que são Nodes extras?',
    // "lumens" fica nos keywords: é o nome antigo e usuários veteranos ainda
    // perguntam por ele — a resposta já corrige a nomenclatura.
    keywords: ['nodes extras', 'extras', 'avulso', 'recarga', 'creditos extras', 'acabaram os nodes', 'lumens', 'lumen'],
    patterns: [/o que sao (nodes extras|lumens)/, /(comprar|recarregar).*(nodes|lumens|creditos)/, /nodes acabaram/],
    modules: ['planos'],
    faq: true,
    build: () => ({
      text:
        'Nodes extras são pacotes avulsos de nodes para quando o mês aperta ' +
        '(antes se chamavam "Lumens"):\n' +
        EXTRA_NODE_PACKS.map(p => `• ${p.name}: ${p.nodes.toLocaleString('pt-BR')} nodes — ${brl(p.price)}`).join('\n') +
        '\nÀ venda para qualquer plano pago. ' + EXTRA_NODES_VALIDITY_COPY +
        ' Os comprados antes de ' + NODES_RULE_EFFECTIVE_SHORT + ' seguem sem validade.' +
        '\nO consumo usa primeiro os Nodes mensais do plano; depois os extras, começando pelo que vence antes.',
      actions: [ACT.planos],
    }),
  },
  {
    id: 'saldo-onde',
    title: 'Onde vejo meu saldo de nodes?',
    keywords: ['saldo', 'quantos nodes', 'meu saldo', 'nodes restantes', 'quanto tenho'],
    patterns: [/onde.*(saldo|nodes)/, /quantos nodes.*(tenho|restam)/],
    build: () => ({
      text:
        'O anel em volta do seu avatar, na barra lateral, mostra o consumo do ciclo — passe o mouse para o detalhe. ' +
        'O saldo completo (mensais + extras) fica em Planos. Em equipe, o saldo exibido é a bolsa do dono do workspace.',
      actions: [ACT.planos],
    }),
  },

  // ── Ferramentas ─────────────────────────────────────────────────────────────
  {
    id: 'spaces-dna',
    title: 'Spaces e Vistas ainda estão disponíveis?',
    keywords: ['space', 'spaces', 'vista mestre', 'vistas', 'dna visual'],
    patterns: [...aboutTool('spaces?'), /o que (e|sao).*(space|vista mestre)/, /vistas.*(disponiveis|descontinuadas)/],
    modules: ['spaces'],
    build: () => ({
      text:
        'Spaces e Vistas foram descontinuados porque os resultados visuais não tinham a consistência necessária. ' +
        'Para criar novas imagens, use Renderizar. Se precisar de ajuda com um projeto antigo, fale com o suporte.',
    }),
  },
  {
    id: 'editar-como',
    title: 'Como funciona o Editar?',
    keywords: ['editar', 'edicao', 'retocar', 'trocar material', 'remover objeto', 'ajuste pontual', 'mascara', 'selecao'],
    patterns: [...aboutTool('editar'), /como (funciona|uso).*edi[cs]ao/, /(trocar|remover|mudar).*(material|objeto|moveis)/],
    modules: ['editar', 'spaces'],
    faq: true,
    suggest: true,
    build: () => ({
      text:
        'O Editar faz alteração localizada sem regenerar o resto: selecione a área, descreva a mudança e o restante da imagem é preservado. ' +
        'Há um controle de qualidade automático — se o resultado não muda a área pedida ou altera o que não devia, a edição é descartada e você não é cobrado. ' +
        'O custo aparece antes de confirmar e varia conforme o tipo de correção.',
    }),
  },
  {
    id: 'custo-editar',
    title: 'Quanto custa uma edição?',
    keywords: ['custo editar', 'editar custo', 'quanto custa editar', 'nodes edicao'],
    patterns: [/quanto custa/, /custo.*(editar|edi[cs]ao|retoque)/],
    modules: ['editar'],
    build: () => ({
      text:
        'O custo depende do tipo de correção e da resolução — o valor exato aparece no botão antes de confirmar. ' +
        'Edições descartadas pelo controle de qualidade não são cobradas.',
    }),
  },
  {
    id: 'ampliar-o-que',
    title: 'Para que serve o Ampliar?',
    keywords: ['ampliar', 'upscale', 'aumentar resolucao', 'nitidez', 'melhorar imagem', 'restaurar'],
    patterns: aboutTool('ampliar'),
    modules: ['ampliar'],
    faq: true,
    suggest: true,
    build: () => upscale3FlagOn() ? {
      text:
        'O Ampliar aumenta a resolução de uma imagem pronta. Você envia a imagem e escolhe 2× ou 4×, pelo mesmo preço: ' +
        `no 2× um render 2K vira 4K; no 4× a imagem chega a ${UPSCALE3_MAX_OUTPUT_SIDE} px no lado maior (8K). ` +
        'Plantas e desenhos técnicos têm um tratamento próprio e saem em PNG, para não borrar o traço fino. ' +
        `Imagens com mais de ${UPSCALE3_MAX_INPUT_SIDE} px no lado maior já são grandes demais para ampliar. ` +
        'O caminho econômico: iterar em 2K no Renderizar e ampliar só a versão aprovada. ' +
        'O Ampliar clássico, com os modos de restauração e o Aprimorar sem ampliar, segue no link "Ampliar clássico" da tela.',
    } : {
      text:
        'O Ampliar aumenta a resolução e a nitidez de uma imagem pronta — o caminho econômico é iterar em 2K e ampliar só a versão aprovada. ' +
        'Há modos para restauração, nitidez e fidelidade, com escala de 2×, 4× ou 8×; o custo aparece antes de confirmar.',
    },
  },
  {
    id: 'custo-ampliar',
    title: 'Quanto custa ampliar uma imagem?',
    keywords: ['ampliar custo', 'upscale custo', 'quanto custa ampliar', 'melhorar resolucao'],
    patterns: [/quanto custa/, /custo.*(ampliar|upscale)/],
    modules: ['ampliar'],
    build: () => upscale3FlagOn() ? {
      text:
        `No Ampliar, é um preço só: ${UPSCALE3_NODES} nodes por imagem, em 2× ou 4×, seja render, foto ou planta. ` +
        'O valor aparece no botão antes de confirmar; se a ampliação falhar, os nodes voltam. ' +
        'No Ampliar clássico (link "Ampliar clássico" na tela), o custo depende do modo, da escala e do tamanho da imagem.',
    } : {
      text:
        'Depende do modo (restauração, nitidez, fidelidade…), da escala (2×, 4× ou 8×) e do tamanho da imagem de entrada. ' +
        'O cálculo exato aparece no botão antes de confirmar — sem surpresa no débito.',
    },
  },
  {
    id: 'finalizar-o-que',
    title: 'O que faço no Finalizar?',
    keywords: ['finalizar', 'pos producao', 'acabamento', 'exportar', 'ajuste de cor', 'comparacao'],
    patterns: [...aboutTool('finalizar'), /pos.?produ[cs]ao/],
    modules: ['finalizar'],
    suggest: true,
    build: () => editV4UiEnabled() ? {
      text:
        'O Finalizar foi incorporado ao Editar: na mesma tela você faz a alteração por IA e a pós-produção da entrega — ajustes de cor e luz não destrutivos, correções rápidas, máscaras, comparação antes/depois e exportação com presets, inclusive em lote. ' +
        'Nada altera o arquivo original; cada ajuste pode ser revisto ou copiado entre imagens.',
      actions: [{ type: 'navigate', label: 'Abrir o Editar', href: '/app/editar' }],
    } : {
      text:
        'O Finalizar é a pós-produção da entrega: ajustes de cor e luz não destrutivos, correções rápidas, máscaras, comparação antes/depois e exportação com presets — inclusive em lote. ' +
        'Nada altera o arquivo original; cada ajuste pode ser revisto ou copiado entre imagens.',
    },
  },
  {
    id: 'planta-humanizada',
    title: 'O que a Planta humanizada faz?',
    keywords: ['planta humanizada', 'planta', 'humanizada', 'planta baixa', 'apresentar planta'],
    patterns: [...aboutTool('planta'), /planta (humanizada|baixa)/],
    modules: ['planta_humanizada'],
    suggest: true,
    build: () => ({
      text:
        'Ela veste a planta técnica com materiais, mobiliário e sombras reais — o cliente leigo passa a ler o espaço sem esforço. ' +
        'Envie a planta (imagem, export do CAD ou print do modelo) e escolha o estilo; paredes, portas e janelas ficam onde estão. ' +
        'Os nomes dos ambientes aparecem por cima da planta antes de você pagar, e renomear ou tirar um ambiente é grátis.',
    }),
  },
  {
    id: 'renderizar-como',
    title: 'Como renderizo a partir do meu modelo?',
    keywords: ['como renderizar', 'primeiro render', 'sketchup', 'revit', 'print', 'comecar', 'upload modelo'],
    patterns: [...aboutTool('renderizar'), /como (renderizo|renderizar|come[cs]o|gero)/, /(sketchup|revit|3d).*(importa|plugin|integra)/],
    modules: ['renderizar', 'dashboard'],
    faq: true,
    build: () => ({
      text:
        'No SketchUp (2021 ou superior), use a extensão oficial da SpaceNode: ela captura a vista atual e o render volta na mesma janela, sem exportar nada. ' +
        'Instale pela página da extensão (no SketchUp: Window → Extension Manager → Install Extension) e clique em Conectar na barra da SpaceNode. ' +
        'Nos outros programas (Revit e afins), o insumo é uma imagem: exporte um print do modelo e envie no Renderizar; não há importação direta de arquivo 3D. ' +
        (render3FlagOn()
          ? 'Antes de gerar, o Renderizar lê o print (ambiente, superfícies e materiais) e o render sai dessa leitura, preso à sua câmera. ' +
            'Você escolhe a luz e pode trocar o material de uma superfície anexando a foto da amostra; o que você não pedir fica como no modelo. ' +
            'Confira o resultado contra o print antes de levar ao cliente.'
          : 'O motor preserva geometria, perspectiva e proporções do seu projeto; você controla estilo e materiais pela direção criativa.'),
      actions: [{ type: 'navigate', label: 'Ver a extensão do SketchUp', href: '/sketchup' }],
    }),
  },

  {
    id: 'ferramentas-overview',
    title: 'Quais ferramentas a SpaceNode oferece?',
    keywords: ['ferramentas', 'modulos', 'recursos', 'o que da pra fazer', 'o que posso fazer', 'visao geral'],
    patterns: [/quais.*(ferramentas|modulos|recursos)/, /o que (da|consigo|posso).*(fazer|criar)/, /(pra|para) que serve a spacenode/],
    faq: true,
    build: () => ({
      text:
        'O atelier hoje: ' + getEnabledModules().map(toolLine).join(' · ') + '. ' +
        'Tudo fica guardado no Histórico.',
      actions: [{ type: 'navigate', label: 'Ir ao Dashboard', href: '/app' }],
    }),
  },

  // ── Histórico e gerações ────────────────────────────────────────────────────
  {
    id: 'historico-onde',
    title: 'Onde encontro minhas gerações?',
    keywords: ['historico', 'minhas imagens', 'minhas geracoes', 'onde esta', 'sumiu', 'encontrar', 'baixar de novo'],
    patterns: [/onde.*(historico|gera[cs](ao|oes)|imagens|videos)/, /(sumiu|perdi|nao (acho|encontro))/],
    modules: ['historico'],
    faq: true,
    suggest: true,
    build: () => ({
      text:
        'Tudo o que você gera nas ferramentas ativas fica no Histórico, na barra lateral — renders, vídeos, ampliações e edições, com filtros por tipo. ' +
        'Cada item abre os detalhes da geração (motor, resolução, nodes, status).',
      actions: [ACT.historico],
    }),
  },
  {
    id: 'geracao-falhou',
    title: 'Uma geração falhou. O que acontece com os nodes?',
    keywords: ['falhou', 'erro', 'falha', 'estorno', 'reembolso', 'devolvido', 'perdeu nodes', 'cobrou errado'],
    patterns: [/(falhou|deu erro|nao saiu)/, /(estorno|reembolso|devolv)/],
    faq: true,
    build: () => ({
      text:
        'Quando uma geração falha depois do débito, os nodes voltam automaticamente pro saldo — no Histórico o item aparece como reembolsado. ' +
        'Se você viu um débito sem estorno numa geração que falhou, me chame pelo fluxo de problema que eu analiso os dados e, se for o caso, preparo um chamado.',
      actions: [ACT.problema],
    }),
  },
  {
    id: 'geracao-demora',
    title: 'Minha geração está demorando. É normal?',
    keywords: ['demorando', 'demora', 'travou', 'processando', 'carregando', 'nao termina', 'tempo'],
    patterns: [/(demora|demorando|travou|preso|nao termina)/],
    build: () => ({
      text:
        'Renders levam de segundos a ~2 minutos, conforme o motor e a resolução. Vídeos levam mais: o Cinemático fica na casa de 2 a 4 minutos. ' +
        'O status fica registrado no Histórico. Se passou muito disso, posso consultar o status da geração agora.',
      actions: [ACT.problema, ACT.historico],
    }),
  },

  // ── Conta, equipe e plataforma ──────────────────────────────────────────────
  {
    id: 'equipe-como',
    title: 'Como funciona a Equipe (workspace)?',
    keywords: ['equipe', 'workspace', 'convidar', 'convite', 'membro', 'colaborador', 'time'],
    patterns: [/como (funciona|uso).*(equipe|workspace|time)/, /convidar.*(membro|colega|equipe)/],
    modules: ['equipe'],
    build: () => ({
      text:
        'Em Equipe você convida colegas por e-mail; todos trabalham nos projetos do workspace e o consumo sai da bolsa de nodes do dono. ' +
        'Cada membro vê o saldo da bolsa na própria sidebar. Convites pendentes ficam na mesma tela.',
      actions: [{ type: 'navigate', label: 'Abrir Equipe', href: '/app/equipe' }],
    }),
  },
  {
    id: 'tema-claro-escuro',
    title: 'Como troco entre tema claro e escuro?',
    keywords: ['tema', 'claro', 'escuro', 'dark', 'light', 'aparencia', 'modo'],
    patterns: [/tema (claro|escuro)/, /(mudar|trocar).*(tema|aparencia|modo)/],
    modules: ['conta'],
    build: () => ({
      text:
        'O seletor de aparência fica na barra lateral (expanda com o mouse) e também em Conta — claro, escuro ou seguir o sistema. ' +
        'A preferência acompanha você entre dispositivos.',
      actions: [{ type: 'navigate', label: 'Abrir Conta', href: '/app/conta' }],
    }),
  },
  {
    id: 'tour-refazer',
    title: 'Como usar a SpaceNode?',
    keywords: ['tour', 'boas vindas', 'onboarding', 'como usar', 'guia', 'passo a passo', 'tutorial', 'apresentacao da plataforma'],
    patterns: [/(rever|refazer|reabrir|abrir).*(tour|guia|onboarding|passo a passo|tutorial)/, /como usar a (plataforma|spacenode)/],
    modules: ['dashboard'],
    build: () => ({
      text:
        'O "Como usar", no fim da barra lateral, abre um passo a passo na própria tela: caixinhas apontam para Renderizar, Editar, ' +
        'Ampliar, Animar, o Histórico, o saldo de nodes e este assistente, e no fim você escolhe por onde começar. ' +
        'Dá para pausar em qualquer passo para me perguntar algo; ao fechar o Nodi, o passo a passo volta de onde parou.',
      actions: [{ type: 'start-tour', label: 'Abrir o Como usar' }],
    }),
  },
  {
    id: 'privacidade-projetos',
    title: 'Meus projetos ficam privados?',
    keywords: ['privacidade', 'privado', 'seguranca', 'quem ve', 'meus dados', 'lgpd'],
    patterns: [/(privad|seguran[cs]a|lgpd)/, /quem (ve|acessa).*(projeto|imagem)/],
    build: () => ({
      text:
        'Sim. Seus projetos e gerações são visíveis só para você — e para o seu workspace, quando você participa de uma equipe. ' +
        'Os detalhes de tratamento de dados estão na Política de Privacidade.',
      actions: [{ type: 'link', label: 'Ler a Política de Privacidade', href: '/privacidade' }],
    }),
  },
  {
    id: 'suporte-contato',
    title: 'Como falo com o suporte?',
    keywords: ['suporte', 'contato', 'ajuda humana', 'whatsapp', 'email', 'falar com alguem', 'atendimento'],
    patterns: [/(falar|contato).*(suporte|humano|atendimento|voces)/, /whatsapp/],
    faq: true,
    build: () => ({
      text:
        `O canal direto é o WhatsApp ${SUPPORT_PHONE_DISPLAY} — ou o e-mail ${SUPPORT_EMAIL}. ` +
        'Se o assunto for uma geração específica, posso antes reunir os dados técnicos e preparar um chamado completo — o suporte resolve mais rápido com o contexto pronto.',
      actions: [ACT.whatsapp, { type: 'copy', label: 'Copiar e-mail', payload: SUPPORT_EMAIL }, ACT.problema],
    }),
  },
]
