// Editar 3.0 — leitura do pedido. SERVER-ONLY.
//
// O usuário só escreve o que quer mudar. Esta leitura (Gemini Flash, ~US$ 0,001)
// diz o tipo do pedido, o que procurar na imagem (em inglês, para o SAM 3), a
// cor quando é pintura e o lugar quando é inserir. O MOTOR e o PREÇO não saem
// do modelo: `kindFor` mapeia a leitura para um tipo do catálogo (config.ts).
// No bench, a mesma leitura (feita pelo Haiku) acertou o tipo em 29 de 30.

import { geminiMultiVisionJson } from '@/lib/gemini'
import type { Edit3Kind } from './config'

export type Edit3Tipo = 'pintura' | 'material' | 'piso' | 'remover' | 'inserir' | 'luz' | 'exposicao'

export interface Edit3Reading {
  tipo: Edit3Tipo
  /** O que o SAM 3 procura, em inglês ("the back wall", "the television"). */
  alvoEn: string
  /** O substantivo simples, para a reserva ("wall", "television"). */
  alvoSimplesEn: string
  /** Pintura: a cor pedida. */
  corHex: string | null
  /** Inserir: onde, normalizado [x0, y0, x1, y1]. */
  caixa: [number, number, number, number] | null
  /** Exposição: escurecer em vez de clarear. */
  escurecer: boolean
  /** Uma frase em português que começa com "Vou …". */
  resumo: string
}

const SYSTEM = `Você lê pedidos de edição de arquitetos brasileiros sobre um render de arquitetura (imagem 1). Pode haver uma imagem 2: a amostra de um material ou objeto que deve aparecer igual.
Responda só JSON, neste formato:
{"tipo":"pintura"|"material"|"piso"|"remover"|"inserir"|"luz"|"exposicao","alvo_en":string,"alvo_simples_en":string,"cor_hex":string|null,"caixa":[y0,x0,y1,x1]|null,"escurecer":boolean,"resumo":string}
Regras:
- "pintura": só trocar a COR de uma superfície pintada e lisa (parede, teto, rodapé, porta pintada). Preencha cor_hex com a cor pedida em hex (#RRGGBB), interpretando nomes do Brasil (verde sálvia #A3B09A, azul petróleo #1F4E5A, terracota #C96A4A, off-white #F2EFE8, branco #F4F3EF, preto #1E1E1E, cinza claro #D9D9D6, areia #D8C8A8). Pintura de móvel, armário, marcenaria, estofado ou objeto NÃO é pintura: é "material".
- "piso": trocar piso, tapete ou revestimento de parede ou bancada (porcelanato, madeira, cimento queimado, ladrilho, azulejo, pedra), SEM imagem 2.
- "material": trocar cor, acabamento ou material de móvel, marcenaria, armário, estofado, cortina ou objeto. Também qualquer troca de material quando existe a imagem 2 (amostra).
- "remover": tirar um objeto.
- "inserir": acrescentar algo que não existe. Preencha "caixa" com o lugar onde o objeto entra, em [y0, x0, y1, x1] de 0 a 1000 na imagem 1, no tamanho real que ele teria. A caixa fica numa parte VISÍVEL e LIVRE da superfície (tampo, piso, parede), sem cobrir nenhum outro objeto (cadeira, monitor, pessoa, móvel na frente); a base da caixa encosta na superfície onde o objeto apoia.
- "luz": mudar a iluminação da cena inteira, hora do dia, acender ou apagar luminárias.
- "exposicao": só clarear, escurecer ou mudar contraste da imagem toda. "escurecer": true quando pedir mais escuro.
- alvo_en: o que deve ser selecionado na imagem 1, em inglês, curto e visual, com artigo ("the back wall", "the upper kitchen cabinets", "the floor", "the rug", "the television"). Para remover, o objeto. Para inserir, luz e exposicao, "".
- alvo_simples_en: o substantivo principal do alvo_en, sem adjetivos ("wall", "cabinets", "floor").
- resumo: uma frase curta em português do Brasil que começa com "Vou", dizendo o que será feito e onde. Ex.: "Vou remover o quadro e refazer a parede atrás, com a sombra."`

const TIPOS: ReadonlySet<string> = new Set(['pintura', 'material', 'piso', 'remover', 'inserir', 'luz', 'exposicao'])

const clean = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''

/** Valida a saída do modelo; nunca confia no formato. */
export function parseEdit3Reading(raw: string): Edit3Reading {
  let data: unknown
  try { data = JSON.parse(raw) } catch { throw new Error('leitura: JSON inválido') }
  // O Gemini às vezes embrulha o objeto numa lista.
  if (Array.isArray(data)) data = data[0]
  const o = (data ?? {}) as Record<string, unknown>
  // Sem tipo válido não se adivinha: "material" por padrão já transformou um
  // "remover" em troca de móvel (03/12). Quem chama lê de novo.
  const rawTipo = typeof o.tipo === 'string' ? o.tipo.trim().toLowerCase() : ''
  if (!TIPOS.has(rawTipo)) throw new Error(`leitura: tipo inválido (${rawTipo.slice(0, 20) || 'vazio'})`)
  const tipo = rawTipo as Edit3Tipo
  const alvoEn = clean(o.alvo_en, 80)
  const alvoSimplesEn = clean(o.alvo_simples_en, 40) || alvoEn.split(/\s+/).pop() || ''
  const corHex = typeof o.cor_hex === 'string' && /^#[0-9a-f]{6}$/i.test(o.cor_hex.trim()) ? o.cor_hex.trim().toUpperCase() : null
  let caixa: Edit3Reading['caixa'] = null
  if (Array.isArray(o.caixa) && o.caixa.length === 4 && o.caixa.every(n => typeof n === 'number' && Number.isFinite(n))) {
    const [y0, x0, y1, x1] = (o.caixa as number[]).map(n => Math.max(0, Math.min(1000, n)) / 1000)
    if (x1 - x0 > 0.01 && y1 - y0 > 0.01) caixa = [x0, y0, x1, y1]
  }
  return {
    tipo, alvoEn, alvoSimplesEn, corHex, caixa,
    escurecer: o.escurecer === true,
    resumo: clean(o.resumo, 200) || 'Vou fazer a edição pedida.',
  }
}

/** Tipo do catálogo para uma leitura. A amostra manda: com ela é sempre "amostra". */
export function kindFor(r: Edit3Reading, hasSample: boolean): Edit3Kind {
  if (hasSample && (r.tipo === 'material' || r.tipo === 'piso' || r.tipo === 'pintura')) return 'amostra'
  switch (r.tipo) {
    case 'pintura': return r.corHex ? 'pintura' : 'movel'
    case 'piso': return 'piso'
    case 'remover': return 'remover'
    case 'inserir': return 'inserir'
    case 'luz': return 'luz'
    case 'exposicao': return 'exposicao'
    default: return 'movel'
  }
}

export async function readEdit3(imageUrl: string, instruction: string, sampleUrl?: string | null): Promise<Edit3Reading> {
  const ask = () => geminiMultiVisionJson({
    system: SYSTEM,
    user: `Pedido do arquiteto: "${instruction.slice(0, 500)}"${sampleUrl ? '\nA imagem 2 é a amostra anexada.' : ''}`,
    imageUrls: sampleUrl ? [imageUrl, sampleUrl] : [imageUrl],
    temperature: 0.1,
    maxTokens: 600,
    timeoutMs: 20_000,
  })
  // Uma leitura fora do formato ganha mais uma chance (~US$ 0,001).
  try {
    return parseEdit3Reading(await ask())
  } catch (err) {
    console.warn('[edit3] leitura fora do formato, lendo de novo:', String((err as Error)?.message ?? err).slice(0, 120))
    return parseEdit3Reading(await ask())
  }
}
