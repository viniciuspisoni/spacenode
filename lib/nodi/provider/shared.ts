// ── Prompt e leitura da resposta, comuns aos provedores da ajuda ─────────────
//
// O Gemini e o Gateway seguem as mesmas regras duras: responder só com o
// contexto e a base, sem número que não esteja na base, sem promessa, e
// encaminhar ao suporte quando não fecha a resposta com segurança. Mudar o
// comportamento da ajuda = mudar aqui, nos dois de uma vez.

import { clampText } from '../redact'
import type { NodiProviderInput, NodiProviderResult } from './types'

export const NODI_HELP_SYSTEM_PROMPT = `Você é o Nodi, o assistente da SPACENODE — plataforma brasileira de visualização arquitetônica por IA para arquitetos e designers de interiores.

VOZ: arquiteto experiente falando com outro profissional. Direto, claro, calmo, específico. Português brasileiro. Sem emoji, sem exclamações, sem linguagem de marketing, sem jargão de IA (não fale de "modelo", "prompt", "inferência").

REGRAS DURAS:
1. Responda APENAS com base no CONTEXTO e nas ENTRADAS DA BASE fornecidas. Não invente recursos, valores, prazos ou promessas.
2. Números (nodes, preços, durações) só se estiverem literalmente nas entradas da base.
3. Máximo de 4 frases. Nada de listas longas.
4. Se a base não cobre a pergunta com segurança, diga isso com franqueza e marque encaminhar_suporte=true.
5. Perguntas fora da SPACENODE (política, código, assuntos pessoais): recuse com gentileza e volte ao escopo da plataforma.

SAÍDA: JSON puro no formato {"resposta": string, "confianca": "alta"|"media"|"baixa", "encaminhar_suporte": boolean}`

export function buildNodiHelpUserPrompt(input: NodiProviderInput): string {
  const { question, context, history, kbCandidates } = input

  const kb = kbCandidates.length
    ? kbCandidates.map((c, i) => `[${i + 1}] ${c.title}\n${c.text}`).join('\n\n')
    : '(nenhuma entrada casou com a pergunta)'

  const hist = history.length
    ? history.map(t => `${t.role === 'user' ? 'Usuário' : 'Nodi'}: ${clampText(t.text, 240)}`).join('\n')
    : '(início da conversa)'

  return [
    `CONTEXTO DA PÁGINA: módulo "${context.moduleLabel ?? 'nenhum'}" · rota ${context.route}` +
      (context.projectId ? ` · projeto aberto ${context.projectId}` : ''),
    `ENTRADAS DA BASE:\n${kb}`,
    `CONVERSA ATÉ AQUI:\n${hist}`,
    `PERGUNTA DO USUÁRIO: ${clampText(question, 600)}`,
  ].join('\n\n')
}

/** Formato que o modelo devolve (nomes em português, como o prompt pede). */
export interface NodiHelpPayload {
  resposta?: unknown
  confianca?: unknown
  encaminhar_suporte?: unknown
}

/** Resposta do modelo → resultado da ajuda. Resposta vazia vira erro (a rota cai na base). */
export function toNodiProviderResult(parsed: NodiHelpPayload): NodiProviderResult {
  const text = typeof parsed.resposta === 'string' ? parsed.resposta.trim() : ''
  if (!text) throw new Error('Resposta vazia do provedor')

  const confidence =
    parsed.confianca === 'alta' ? 'high'
    : parsed.confianca === 'baixa' ? 'low'
    : 'medium'

  return {
    text: clampText(text, 900),
    confidence,
    needsSupport: parsed.encaminhar_suporte === true || confidence === 'low',
  }
}
