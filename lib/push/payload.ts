// Web Push · o que vai dentro do aviso. Lógica pura, sem rede.
//
// O payload é pequeno (bem abaixo do teto de ~4 KB dos serviços de push) e
// genérico de propósito: nada de nome de projeto, prompt ou imagem. O aviso
// aparece na tela de bloqueio e na central de notificações, que outras
// pessoas podem ver, e o mesmo navegador pode ser de um computador
// compartilhado do escritório.
//
// O clique abre SEMPRE uma rota do próprio app (/app/...): o service worker
// confere de novo com APP_PATH_RE, que é copiado em public/sw.js (um teste
// garante que as duas cópias não se separam).

import { resolutionTag, type Upscale3Dims } from '@/lib/upscale3/scale'

export interface PushPayload {
  /** Versão do formato, para o service worker poder evoluir sem quebrar. */
  v: 1
  title: string
  body: string
  /** Caminho do app aberto no clique. Sempre /app/... */
  url: string
  /** Avisos com a mesma tag se substituem em vez de empilhar. */
  tag: string
}

/** Só caminhos do app: /app, /app/... e query simples. Nada de // nem esquema. */
export const APP_PATH_RE = /^\/app(?:\/[A-Za-z0-9\-._~/]*)?(?:\?[A-Za-z0-9\-._~=&%]*)?$/

export const HISTORY_PATH = '/app/history'
export const ANIMAR_PATH = '/app/video'
export const AMPLIAR_PATH = '/app/ampliar-3'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function safeAppPath(url: unknown, fallback = HISTORY_PATH): string {
  return typeof url === 'string' && APP_PATH_RE.test(url) && !url.includes('//') ? url : fallback
}

/** Histórico já com o item aberto (o detalhe lê ?item=). */
export function historyItemPath(renderId: string | null | undefined): string {
  return renderId && UUID_RE.test(renderId) ? `${HISTORY_PATH}?item=${renderId}` : HISTORY_PATH
}

const px = (n: number) => Math.round(n).toLocaleString('pt-BR')

// ── Animar ──────────────────────────────────────────────────────────────────

export function videoReadyPush(job: { id: string; render_id: string | null }): PushPayload {
  return {
    v: 1,
    title: 'Seu vídeo ficou pronto',
    body: 'Já está no Histórico, pronto para ver e baixar.',
    url: historyItemPath(job.render_id),
    tag: `video-${job.id}`,
  }
}

export function videoFailedPush(job: { id: string }): PushPayload {
  return {
    v: 1,
    title: 'O vídeo não saiu desta vez',
    body: 'Os nodes voltaram para a sua conta. Dá para tentar de novo no Animar.',
    url: ANIMAR_PATH,
    // Mesma tag do "pronto": um job só tem um desfecho, e se dois avisos
    // corressem juntos o último substitui o primeiro.
    tag: `video-${job.id}`,
  }
}

// ── Ampliar 3.0 ─────────────────────────────────────────────────────────────

/**
 * Só vale avisar o que demora: saída em 4K ou 8K (as que levam de dezenas de
 * segundos a alguns minutos). Um 2× pequeno volta em segundos, com a pessoa
 * ainda olhando a tela, e um aviso ali seria ruído. A tela usa a mesma regra
 * para decidir se oferece os avisos.
 */
export function isLongUpscale(target: Upscale3Dims): boolean {
  return resolutionTag(target) !== null
}

export function upscaleReadyPush(out: { renderId: string | null; width: number; height: number }): PushPayload {
  const tag = resolutionTag(out)
  return {
    v: 1,
    title: 'Sua imagem ampliada ficou pronta',
    body: `${px(out.width)} × ${px(out.height)} px${tag ? ` · ${tag}` : ''}. Já está no Histórico, pronta para baixar.`,
    url: historyItemPath(out.renderId),
    tag: out.renderId ? `ampliar-${out.renderId}` : 'ampliar',
  }
}

export function upscaleFailedPush(refundedNodes: number): PushPayload {
  return {
    v: 1,
    title: 'A ampliação não saiu desta vez',
    body: refundedNodes > 0
      ? `Seus ${refundedNodes} nodes foram devolvidos. Dá para tentar de novo no Ampliar.`
      : 'Dá para tentar de novo no Ampliar.',
    url: AMPLIAR_PATH,
    tag: 'ampliar-falha',
  }
}
