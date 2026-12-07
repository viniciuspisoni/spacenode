// ── Eventos de janela do Nodi (client-safe, sem dependências) ────────────────
//
// O painel é montado uma vez no layout (components/nodi/NodiRoot) e conversa
// com o resto do app por eventos de janela, para nenhuma tela precisar
// importar o painel inteiro. Quem usa hoje: o "Como usar" (passo a passo da
// sidebar) abre o Nodi com uma pergunta da base e retoma quando ele fecha.

/** Abre o painel. detail opcional: NodiOpenDetail (pergunta da base a responder). */
export const NODI_OPEN_EVENT = 'spn:nodi:open'
/** Enriquecimento de contexto pela página (detail = objeto {chave: valor} de strings curtas). */
export const NODI_CONTEXT_EVENT = 'spn:nodi:context'
/** Emitido quando o painel fecha. detail: NodiClosedDetail. */
export const NODI_CLOSED_EVENT = 'spn:nodi:closed'

export interface NodiOpenDetail {
  /** Entrada da base de conhecimento (lib/nodi/knowledge/entries.ts) a responder ao abrir. */
  kbId?: string
  /** Pergunta como aparece no chat (o título da entrada). */
  title?: string
}

export interface NodiClosedDetail {
  /** true = a pessoa fechou (×, minimizar, Esc); false = fechou por uma ação que navega. */
  byUser: boolean
}

/** Abre o Nodi; com kbId, já responde aquela dúvida da base (determinística, sem custo de IA). */
export function openNodi(detail?: NodiOpenDetail): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<NodiOpenDetail>(NODI_OPEN_EVENT, { detail: detail ?? {} }))
}

/** Lê o detail de NODI_OPEN_EVENT aceitando só strings curtas (evento de janela é entrada externa). */
export function readOpenDetail(e: Event): NodiOpenDetail {
  const raw = (e as CustomEvent<unknown>).detail
  if (!raw || typeof raw !== 'object') return {}
  const { kbId, title } = raw as Record<string, unknown>
  const out: NodiOpenDetail = {}
  if (typeof kbId === 'string' && /^[a-z0-9-]{1,48}$/.test(kbId)) out.kbId = kbId
  if (typeof title === 'string' && title.length <= 120) out.title = title
  return out
}
