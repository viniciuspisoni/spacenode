'use client'

// Estado do Animar 3.0 — o fluxo do Animar com duas escolhas a mais:
//
//   imagem → leitura (grátis) → movimento / termina em / formato / duração /
//   motor → gerar
//
// A imagem (e a final, quando há) sobe UMA vez direto pro Storage; a mesma
// chave serve à leitura e à geração. A geração roda na fila do servidor
// (video_jobs, acompanhada por /api/video/jobs/[id]): a aba pode fechar, o job
// continua e o cron conclui.

import { useCallback, useEffect, useReducer, useRef } from 'react'
import { uploadDirect } from '@/lib/storage/direct-upload-client'
import { jsonOrNull } from '@/lib/http/fetch-json'
// Só o tipo: reading.ts chama o Gemini e não pode entrar no bundle do browser.
import type { ImageReading } from '@/lib/video/direction/reading'
import { isTakeId, takesFor, type TakeId } from '@/lib/video/direction/takes'
import { isDurationId, isFormatId, type DurationId, type FormatId } from '@/lib/video/direction/engines'
import type { Animar3EngineId, Animar3EngineView } from '@/lib/animar3/engines'

export type EndMode = 'same' | 'other'

/** Leitura neutra quando a visão falha (a mesma de lib/video/direction/reading). */
const NEUTRAL_READING: ImageReading = {
  space: 'interior', subject: '', summary: '', label: 'Projeto', ambient: [], anchors: [],
  recommended: ['aproximar', 'deslizar', 'afastar'], reason: '', isTechnical: false, source: 'fallback',
}

export interface Animar3Result {
  outputUrl: string
  inputUrl: string
  /** Movimento gravado (motion_id) ou 'transicao'. */
  take: string
  format: string
  duration: string
  nodesCharged: number
  /** renders.id: destaca o vídeo aberto na galeria. */
  historyId?: string | null
}

export interface EndImage {
  preview: string
  key: string | null
}

export interface Animar3State {
  imagePreview: string | null
  imageSize: { w: number; h: number } | null
  sourceKey: string | null
  phase: 'empty' | 'reading' | 'ready' | 'generating' | 'success'
  reading: ImageReading | null
  take: TakeId
  takeTouched: boolean
  endMode: EndMode
  end: EndImage | null
  format: FormatId
  duration: DurationId
  engine: Animar3EngineId
  note: string
  credits: number
  jobId: string | null
  startedAt: number | null
  /** Motor do job em andamento (para a espera estimada). */
  runningEngine: Animar3EngineId | null
  result: Animar3Result | null
  error: string | null
  /** Vídeos gerados nesta visita: a galeria recarrega quando nasce um novo. */
  generated: number
}

type Action =
  | { type: 'image'; preview: string; size: { w: number; h: number } }
  | { type: 'clear' }
  | { type: 'uploaded'; sourceKey: string }
  | { type: 'read'; reading: ImageReading }
  | { type: 'take'; take: TakeId }
  | { type: 'endMode'; endMode: EndMode }
  | { type: 'end'; end: EndImage | null }
  | { type: 'format'; format: FormatId }
  | { type: 'duration'; duration: DurationId }
  | { type: 'engine'; engine: Animar3EngineId }
  | { type: 'note'; note: string }
  | { type: 'generating'; startedAt?: number; engine?: Animar3EngineId | null }
  | { type: 'job'; jobId: string; credits?: number | null }
  | { type: 'success'; result: Animar3Result; credits?: number | null; fresh?: boolean }
  | { type: 'error'; message: string; credits?: number | null }
  | { type: 'dismiss' }
  | { type: 'back' }

const EMPTY = {
  imagePreview: null, imageSize: null, sourceKey: null, reading: null, takeTouched: false,
  endMode: 'same', end: null, jobId: null, startedAt: null, runningEngine: null, result: null, error: null,
} as const

function reducer(s: Animar3State, a: Action): Animar3State {
  switch (a.type) {
    case 'image':
      return {
        ...s, ...EMPTY, phase: 'reading', imagePreview: a.preview, imageSize: a.size,
        // Vertical vira Reels por padrão; o resto, apresentação 16:9.
        format: a.size.h > a.size.w * 1.15 ? '9:16' : s.format === '9:16' ? '16:9' : s.format,
      }
    case 'clear':
      return { ...s, ...EMPTY, phase: 'empty' }
    case 'uploaded':
      return { ...s, sourceKey: a.sourceKey }
    case 'read': {
      const options = takesFor(a.reading)
      const take = s.takeTouched && options.includes(s.take) ? s.take : options[0]
      return { ...s, reading: a.reading, take, phase: s.phase === 'reading' ? 'ready' : s.phase }
    }
    case 'take':
      return { ...s, take: a.take, takeTouched: true, error: null }
    case 'endMode':
      return { ...s, endMode: a.endMode, error: null }
    case 'end':
      return { ...s, end: a.end, error: null }
    case 'format':
      return { ...s, format: a.format }
    case 'duration':
      return { ...s, duration: a.duration }
    case 'engine':
      return { ...s, engine: a.engine, error: null }
    case 'note':
      return { ...s, note: a.note.slice(0, 200) }
    case 'generating':
      return {
        ...s, phase: 'generating', error: null, result: null,
        startedAt: a.startedAt ?? Date.now(), runningEngine: a.engine ?? null,
      }
    case 'job':
      return { ...s, jobId: a.jobId, credits: a.credits ?? s.credits }
    case 'success': {
      const take = isTakeId(a.result.take) ? a.result.take : s.take
      return {
        ...s, phase: 'success', jobId: null, runningEngine: null, result: a.result, error: null,
        credits: a.credits ?? s.credits,
        generated: a.fresh ? s.generated + 1 : s.generated,
        take, takeTouched: take !== s.take || s.takeTouched,
        format: isFormatId(a.result.format) ? a.result.format : s.format,
        duration: isDurationId(a.result.duration) ? a.result.duration : s.duration,
      }
    }
    case 'error':
      return {
        ...s, jobId: null, runningEngine: null, error: a.message, credits: a.credits ?? s.credits,
        phase: s.phase === 'generating' ? (s.imagePreview ? 'ready' : 'empty') : s.phase,
      }
    case 'dismiss':
      return { ...s, error: null }
    case 'back':
      return { ...s, phase: s.imagePreview ? (s.reading ? 'ready' : 'reading') : 'empty', error: null, result: null }
  }
}

interface JobView {
  id: string
  status: 'submitting' | 'processing' | 'completed' | 'failed'
  duration: string
  aspectRatio: string
  motionId: string
  videoType: string
  inputUrl: string
  outputUrl: string | null
  nodesCharged: number
  renderId: string | null
  credits: number | null
  createdAt: string
  error: string | null
}

function toResult(job: JobView): Animar3Result {
  return {
    outputUrl: job.outputUrl!, inputUrl: job.inputUrl, take: job.motionId,
    format: job.aspectRatio, duration: job.duration, nodesCharged: job.nodesCharged,
    historyId: job.renderId,
  }
}

function engineOfJob(job: JobView): Animar3EngineId | null {
  if (job.videoType === 'animar3-polaris') return 'polaris'
  if (job.videoType === 'animar3-capella') return 'capella'
  return null
}

// Último job que esta aba disparou: quem fecha a aba e volta encontra o vídeo
// pronto no palco. Chave própria, para não cruzar com o Animar clássico.
const PENDING_KEY = 'spn:animar3:pending-job'
const PENDING_TTL_MS = 24 * 60 * 60 * 1000

function rememberJob(jobId: string) {
  try { localStorage.setItem(PENDING_KEY, JSON.stringify({ jobId, at: Date.now() })) } catch { /* modo privado */ }
}
function forgetJob() {
  try { localStorage.removeItem(PENDING_KEY) } catch { /* modo privado */ }
}
function pendingJob(): string | null {
  try {
    const raw = localStorage.getItem(PENDING_KEY)
    if (!raw) return null
    const { jobId, at } = JSON.parse(raw) as { jobId?: unknown; at?: unknown }
    if (typeof jobId !== 'string' || typeof at !== 'number' || Date.now() - at > PENDING_TTL_MS) {
      forgetJob()
      return null
    }
    return jobId
  } catch {
    return null
  }
}

/** Motor que vai de fato: o escolhido, ou o primeiro que faz o pedido. */
export function effectiveEngine(
  engines: Animar3EngineView[], chosen: Animar3EngineId, take: TakeId, withEnd: boolean,
): Animar3EngineView {
  const ok = (e: Animar3EngineView) => (withEnd ? e.supportsEnd : e.takes.includes(take))
  const picked = engines.find(e => e.id === chosen)
  if (picked && ok(picked)) return picked
  return engines.find(ok) ?? picked ?? engines[0]
}

/** Pedido que o Nodi preparou para esta tela (handoff), já validado. */
export interface Animar3Handoff {
  engine?: Animar3EngineId
  duration?: DurationId
  take?: TakeId
  format?: FormatId
  note?: string
}

/**
 * Lê o handoff do Nodi (settings no vocabulário de lib/nodi/v3/modules3:
 * motor, duracao, movimento, formato; prompt = ajuste). O que não for valor
 * válido desta tela fica de fora: o usuário escolhe.
 */
export function readAnimar3Handoff(
  engines: Animar3EngineView[],
  settings: Record<string, string> | undefined,
  prompt: string | undefined,
): Animar3Handoff {
  const s = settings ?? {}
  const out: Animar3Handoff = {}
  const engine = engines.find(e => e.id === s.motor)
  if (engine) out.engine = engine.id
  if (isDurationId(s.duracao)) out.duration = s.duracao
  if (isTakeId(s.movimento)) out.take = s.movimento
  if (isFormatId(s.formato)) out.format = s.formato
  const note = prompt?.trim().slice(0, 200)
  if (note) out.note = note
  return out
}

export function useAnimar3(opts: {
  initialCredits: number
  engines: Animar3EngineView[]
  defaultEngine: Animar3EngineId
}) {
  const { engines } = opts
  const [state, dispatch] = useReducer(reducer, {
    ...EMPTY, phase: 'empty', take: 'aproximar', format: '16:9', duration: '5',
    engine: opts.defaultEngine, note: '', credits: opts.initialCredits, generated: 0,
  } as Animar3State)
  const imageToken = useRef(0)
  const endToken = useRef(0)
  const inFlight = useRef(false)
  const touched = useRef(false)

  const withEnd = state.endMode === 'other'
  const engine = effectiveEngine(engines, state.engine, state.take, withEnd)
  const nodeCost = engine.nodes[state.duration]

  // Imagem nova → sobe pro Storage e lê. Corrida: só a última imagem vale.
  const setImage = useCallback(async (file: File, preview: string, size: { w: number; h: number }) => {
    touched.current = true
    const token = ++imageToken.current
    dispatch({ type: 'image', preview, size })
    try {
      const { key } = await uploadDirect(file, 'animar-source', {}, { confirm: false })
      if (imageToken.current !== token) return
      dispatch({ type: 'uploaded', sourceKey: key })
      const res = await fetch('/api/video/read', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceKey: key }),
      })
      const data = (await jsonOrNull(res)) as { reading?: ImageReading } | null
      if (imageToken.current !== token) return
      dispatch({ type: 'read', reading: res.ok && data?.reading ? data.reading : NEUTRAL_READING })
    } catch (error) {
      if (imageToken.current !== token) return
      console.error('[animar3] upload/leitura falhou:', error)
      dispatch({ type: 'clear' })
      dispatch({ type: 'error', message: 'Não foi possível enviar a imagem. Verifique a conexão e tente de novo.' })
    }
  }, [])

  const setEndImage = useCallback(async (file: File, preview: string) => {
    const token = ++endToken.current
    dispatch({ type: 'end', end: { preview, key: null } })
    try {
      const { key } = await uploadDirect(file, 'animar-source', {}, { confirm: false })
      if (endToken.current !== token) return
      dispatch({ type: 'end', end: { preview, key } })
    } catch (error) {
      if (endToken.current !== token) return
      console.error('[animar3] upload da imagem final falhou:', error)
      dispatch({ type: 'end', end: null })
      dispatch({ type: 'error', message: 'Não foi possível enviar a imagem final. Tente de novo.' })
    }
  }, [])

  const clearEnd = useCallback(() => {
    endToken.current++
    dispatch({ type: 'end', end: null })
  }, [])

  const clear = useCallback(() => {
    imageToken.current++
    endToken.current++
    dispatch({ type: 'clear' })
  }, [])

  // Retomada: voltar à página reencontra o vídeo, ainda na fila (segue o
  // progresso) ou já pronto com a aba fechada (abre no palco).
  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const pending = pendingJob()
        if (!pending) return
        const res = await fetch(`/api/video/jobs/${pending}`, { cache: 'no-store' })
        const data = (await jsonOrNull(res)) as { job?: JobView } | null
        if (!active || touched.current) return
        const job = res.ok ? data?.job : null
        if (!job) {
          if (res.status === 404) forgetJob()
          return
        }
        if (job.status === 'completed' && job.outputUrl) {
          forgetJob()
          dispatch({ type: 'success', result: toResult(job), credits: job.credits })
        } else if (job.status === 'failed') {
          forgetJob()
          dispatch({ type: 'error', message: job.error ?? 'A geração falhou. Os nodes foram devolvidos.', credits: job.credits })
        } else {
          inFlight.current = true
          dispatch({ type: 'generating', startedAt: new Date(job.createdAt).getTime(), engine: engineOfJob(job) })
          dispatch({ type: 'job', jobId: job.id, credits: job.credits })
        }
      } catch { /* O histórico continua disponível. */ }
    })()
    return () => { active = false }
  }, [])

  // Poll do job ativo.
  useEffect(() => {
    if (!state.jobId) return
    let active = true
    let timer: ReturnType<typeof setTimeout> | null = null
    const jobId = state.jobId
    const poll = async () => {
      try {
        const res = await fetch(`/api/video/jobs/${jobId}`, { cache: 'no-store' })
        const data = (await jsonOrNull(res)) as { job?: JobView } | null
        if (!active) return
        const job = res.ok ? data?.job : null
        if (job?.status === 'completed' && job.outputUrl) {
          inFlight.current = false
          forgetJob()
          dispatch({ type: 'success', result: toResult(job), credits: job.credits, fresh: true })
          return
        }
        if (job?.status === 'failed') {
          inFlight.current = false
          forgetJob()
          dispatch({ type: 'error', message: job.error ?? 'A geração falhou. Os nodes foram devolvidos.', credits: job.credits })
          return
        }
      } catch { /* Rede instável: o cron segue reconciliando no servidor. */ }
      if (active) timer = setTimeout(poll, 4000)
    }
    void poll()
    return () => { active = false; if (timer) clearTimeout(timer) }
  }, [state.jobId])

  const generate = useCallback(async () => {
    if (!state.sourceKey || inFlight.current || state.phase === 'generating') return
    if (withEnd && !state.end?.key) return
    inFlight.current = true
    touched.current = true
    dispatch({ type: 'generating', engine: engine.id })
    const requestId = crypto.randomUUID()
    const body = JSON.stringify({
      requestId, sourceKey: state.sourceKey, endKey: withEnd ? state.end?.key : undefined,
      engine: engine.id, take: state.take, format: state.format, duration: state.duration,
      note: state.note.trim() || undefined, reading: state.reading,
    })
    const post = () => fetch('/api/animar3/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
    try {
      // A mesma chave é reenviada se a conexão cair: o servidor nunca debita duas vezes.
      let res: Response
      try { res = await post() } catch { res = await post() }
      const data = (await jsonOrNull(res)) as { jobId?: string; job?: JobView; error?: string } | null
      if (!res.ok || !data?.jobId) throw new Error(data?.error ?? 'Falha ao iniciar a geração.')
      rememberJob(data.jobId)
      dispatch({ type: 'job', jobId: data.jobId, credits: data.job?.credits })
    } catch (error) {
      try {
        const rec = await fetch(`/api/video/jobs?requestId=${requestId}`, { cache: 'no-store' })
        const data = (await jsonOrNull(rec)) as { job?: JobView | null } | null
        if (rec.ok && data?.job && data.job.status !== 'failed') {
          rememberJob(data.job.id)
          dispatch({ type: 'job', jobId: data.job.id, credits: data.job.credits })
          return
        }
      } catch { /* segue para o erro */ }
      inFlight.current = false
      dispatch({ type: 'error', message: error instanceof Error && error.message ? error.message : 'Falha de conexão. Tente novamente.' })
    }
  }, [state.sourceKey, state.phase, state.end?.key, state.take, state.format, state.duration, state.note, state.reading, withEnd, engine.id])

  return { state, dispatch, setImage, setEndImage, clearEnd, clear, generate, engine, nodeCost, withEnd }
}

export type Animar3Dispatch = ReturnType<typeof useAnimar3>['dispatch']
