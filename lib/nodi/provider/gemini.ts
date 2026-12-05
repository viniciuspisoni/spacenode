// ── Provedor Gemini do Nodi ───────────────────────────────────────────────────
//
// Reusa lib/gemini (Gemini direto, retry de transiente embutido) — o mesmo
// caminho do DNA/briefing. Saída JSON estrita; qualquer coisa fora do contrato
// vira erro e a rota cai no fallback determinístico da base de conhecimento.
//
// O prompt (./shared) trava o comportamento: responder SÓ com o que está no
// contexto e nas entradas da base; sem número/valor que não esteja ali; sem
// prometer recurso; incerteza → dizer que não confirma e encaminhar_suporte=true.

import { geminiTextJson } from '@/lib/gemini'
import { NODI_HELP_SYSTEM_PROMPT, buildNodiHelpUserPrompt, toNodiProviderResult, type NodiHelpPayload } from './shared'
import type { NodiAiProvider, NodiProviderInput, NodiProviderResult } from './types'

export const geminiNodiProvider: NodiAiProvider = {
  id: 'gemini',
  async answer(input: NodiProviderInput): Promise<NodiProviderResult> {
    const raw = await geminiTextJson({
      system: NODI_HELP_SYSTEM_PROMPT,
      user: buildNodiHelpUserPrompt(input),
      temperature: 0.3,
      maxTokens: 450,
      timeoutMs: 12_000,
    })
    return toNodiProviderResult(JSON.parse(raw) as NodiHelpPayload)
  },
}
