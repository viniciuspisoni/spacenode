import type { NodiV2Tier } from './llm'

const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Knowledge shortcuts are for standalone questions, never execution or follow-ups. */
export function canUseKnowledgeShortcut(message: string, historyLength: number, hasAttachment: boolean): boolean {
  if (hasAttachment || historyLength > 0) return false
  const normalized = normalize(message)
  if (/\b(gera|gerar|gere|cria|criar|faz|faca|refaz|refazer|aplique|aplicar|configure|configurar|monte|montar|analise|analisar|compare|comparar|me ajude|quero)\b/.test(normalized)) return false
  return /^(como|quanto|qual|quais|onde|por que|o que|posso)\b/.test(normalized.trim())
}

// Pedidos que vão para o cérebro (GPT-6.2 Sol): planejar o projeto, várias
// etapas, segunda opinião. A única falha do Luna no bench foi pedir mais
// informação em vez de montar um plano (F08). "Plano" sozinho NÃO entra: na
// SpaceNode costuma ser o plano de assinatura ("qual plano tem 4K?").
const BRAIN_PATTERNS: RegExp[] = [
  /\bplanej\w*/,
  /\b(monte|montar|monta|faca|fazer|faz|crie|criar|cria|organize|organizar|sugira|sugerir|me de|preciso de)\s+(um|o|uns|meu)?\s*(plano|cronograma|roteiro)\b/,
  /\bplano\s+(de|do|da|pra|para)\s+(apresenta\w*|projeto|entrega\w*|trabalho|acao|cliente|imagens|renders?|producao)\b/,
  /\bcronograma\b/,
  /\broteiro\s+(de|da|do|para|pra)\b/,
  /\b(estrategia|passo a passo do projeto|proximas etapas do projeto)\b/,
  /\bsegunda opiniao\b/,
]

/** Luna para tudo; Sol só para planejamento e pedidos de várias etapas. */
export function pickNodiV2Tier(message: string): NodiV2Tier {
  const normalized = normalize(message)
  return BRAIN_PATTERNS.some(re => re.test(normalized)) ? 'brain' : 'fast'
}
