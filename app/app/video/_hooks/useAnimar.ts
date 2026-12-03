'use client'

// Estado do Animar 3.0 — um fluxo, quatro passos:
//
//   imagem → leitura (automática, grátis) → take/formato/duração → gerar
//
// A imagem sobe UMA vez direto pro Storage assim que é escolhida; a mesma
// chave serve à leitura e à geração. A geração roda na fila do servidor
// (video_jobs): a aba pode fechar, o job continua e o cron conclui.

import { useCallback, useEffect, useReducer, useRef } from 'react'
import { uploadDirect } from '@/lib/storage/direct-upload-client'
import { jsonOrNull } from '@/lib/http/fetch-json'
import { isTakeId, takesFor, type TakeId } from '@/lib/video/direction/takes'
import type { ImageReading } from '@/lib/video/direction/reading'
import { isDurationId, isFormatId, nodesFor, type DurationId, type FormatId } from '@/lib/video/direction/engines'

export interface AnimarResult {
  outputUrl: string
  inputUrl: string
  take: string
  format: string
  duration: string
  nodesCharged: number
  // Linha do histórico (renders.id) — destaca o card aberto no carrossel.
  historyId?: string | null
}

// Último job que esta aba disparou. Quem fecha a aba e volta encontra o vídeo
// pronto no palco, em vez de um palco vazio e o vídeo escondido no histórico.
const PENDING_KEY = 'spn:animar:pending-job'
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

export interface AnimarState {
  imageFile: File | null
  imagePreview: string | null
  imageSize: { w: number; h: number } | null
  sourceKey: string | null
  phase: 'empty' | 'reading' | 'ready' | 'generating' | 'success' | 'error'
  reading: ImageReading | null
  take: TakeId
  takeTouched: boolean
  format: FormatId
  duration: DurationId
  note: string
  credits: number
  jobId: string | null
  startedAt: number | null
  result: AnimarResult | null
  error: string | null
  // Vídeos gerados nesta visita: o carrossel recarrega só quando nasce um novo.
  generated: number
}

type Action =
  | { type: 'image'; file: File; preview: string; size: { w: number; h: number } }
  | { type: 'clear' }
  | { type: 'uploaded'; sourceKey: string }
  | { type: 'read'; reading: ImageReading }
  | { type: 'take'; take: TakeId }
  | { type: 'format'; format: FormatId }
  | { type: 'duration'; duration: DurationId }
  | { type: 'note'; note: string }
  | { type: 'generating'; startedAt?: number }
  | { type: 'job'; jobId: string; credits?: number | null }
  | { type: 'success'; result: AnimarResult; credits?: number | null; fresh?: boolean }
  | { type: 'error'; message: string; credits?: number | null }
  | { type: 'back' }
  | { type: 'reuse'; take?: TakeId; format?: FormatId; duration?: DurationId }

const EMPTY = {
  imageFile: null, imagePreview: null, imageSize: null, sourceKey: null,
  reading: null, takeTouched: false, jobId: null, startedAt: null, result: null, error: null,
} as const

function reducer(s: AnimarState, a: Action): AnimarState {
  switch (a.type) {
    case 'image':
      return {
        ...s, ...EMPTY, phase: 'reading',
        imageFile: a.file, imagePreview: a.preview, imageSize: a.size,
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
      return { ...s, take: a.take, takeTouched: true }
    case 'format':
      return { ...s, format: a.format }
    case 'duration':
      return { ...s, duration: a.duration }
    case 'note':
      return { ...s, note: a.note.slice(0, 200) }
    case 'generating':
      return { ...s, phase: 'generating', error: null, startedAt: a.startedAt ?? Date.now() }
    case 'job':
      return { ...s, jobId: a.jobId, credits: a.credits ?? s.credits }
    case 'success': {
      // O painel acompanha o vídeo em foco: "Novo take" parte da mesma configuração.
      const take = isTakeId(a.result.take) ? a.result.take : s.take
      return {
        ...s, phase: 'success', jobId: null, result: a.result, credits: a.credits ?? s.credits,
        generated: a.fresh ? s.generated + 1 : s.generated,
        take, takeTouched: take !== s.take || s.takeTouched,
        format: isFormatId(a.result.format) ? a.result.format : s.format,
        duration: isDurationId(a.result.duration) ? a.result.duration : s.duration,
      }
    }
    case 'error':
      return {
        ...s, jobId: null, error: a.message, credits: a.credits ?? s.credits,
        phase: s.imageFile || s.phase === 'generating' ? 'error' : 'empty',
      }
    case 'back':
      return { ...s, phase: s.imageFile ? (s.reading ? 'ready' : 'reading') : 'empty', error: null, result: null }
    case 'reuse':
      return {
        ...s,
        take: a.take ?? s.take, takeTouched: a.take ? true : s.takeTouched,
        format: a.format ?? s.format, duration: a.duration ?? s.duration,
      }
  }
}

interface JobView {
  id: string
  status: 'submitting' | 'processing' | 'completed' | 'failed'
  duration: string
  aspectRatio: string
  motionId: string
  inputUrl: string
  outputUrl: string | null
  nodesCharged: number
  renderId: string | null
  credits: number | null
  createdAt: string
  error: string | null
}

function toResult(job: JobView): AnimarResult {
  return {
    outputUrl: job.outputUrl!, inputUrl: job.inputUrl, take: job.motionId,
    format: job.aspectRatio, duration: job.duration, nodesCharged: job.nodesCharged,
    historyId: job.renderId,
  }
}

export function useAnimar(initialCredits: number) {
  const [state, dispatch] = useReducer(reducer, {
    ...EMPTY, phase: 'empty', take: 'aproximar', format: '16:9', duration: '5',
    note: '', credits: initialCredits, generated: 0,
  } as AnimarState)
  const fileRef = useRef<File | null>(null)
  const inFlight = useRef(false)
  const touched = useRef(false)

  // Imagem nova → sobe pro Storage e lê. Corrida: só a última imagem vale.
  const setImage = useCallback(async (file: File, preview: string, size: { w: number; h: number }) => {
    touched.current = true
    fileRef.current = file
    dispatch({ type: 'image', file, preview, size })
    try {
      const { key } = await uploadDirect(file, 'animar-source', {}, { confirm: false })
      if (fileRef.current !== file) return
      dispatch({ type: 'uploaded', sourceKey: key })
      const res = await fetch('/api/video/read', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceKey: key }),
      })
      const data = (await jsonOrNull(res)) as { reading?: ImageReading; error?: string } | null
      if (fileRef.current !== file) return
      if (res.ok && data?.reading) dispatch({ type: 'read', reading: data.reading })
      else dispatch({ type: 'read', reading: neutral() })
    } catch (error) {
      if (fileRef.current !== file) return
      console.error('[animar] upload/leitura falhou:', error)
      fileRef.current = null
      dispatch({ type: 'clear' })
      dispatch({ type: 'error', message: 'Não foi possível enviar a imagem. Verifique a conexão e tente de novo.' })
    }
  }, [])

  const clear = useCallback(() => {
    fileRef.current = null
    dispatch({ type: 'clear' })
  }, [])

  // Retomada: voltar à página reencontra o vídeo — ainda na fila (segue o
  // progresso) ou já concluído com a aba fechada (abre pronto no palco).
  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const res = await fetch('/api/video/jobs', { cache: 'no-store' })
        const data = (await jsonOrNull(res)) as { job?: JobView | null } | null
        if (!active || touched.current) return
        if (res.ok && data?.job) {
          rememberJob(data.job.id)
          dispatch({ type: 'generating', startedAt: new Date(data.job.createdAt).getTime() })
          dispatch({ type: 'job', jobId: data.job.id, credits: data.job.credits })
          return
        }
        const pending = pendingJob()
        if (!pending) return
        const done = await fetch(`/api/video/jobs/${pending}`, { cache: 'no-store' })
        const view = (await jsonOrNull(done)) as { job?: JobView } | null
        if (!active || touched.current) return
        const job = done.ok ? view?.job : null
        if (job?.status === 'completed' && job.outputUrl) {
          forgetJob()
          dispatch({ type: 'success', result: toResult(job), credits: job.credits })
        } else if (job?.status === 'failed') {
          forgetJob()
          dispatch({ type: 'error', message: job.error ?? 'A geração falhou. Os nodes foram devolvidos.', credits: job.credits })
        } else if (!job && done.status === 404) {
          forgetJob()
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
      if (active) timer = setTimeout(poll, 5000)
    }
    void poll()
    return () => { active = false; if (timer) clearTimeout(timer) }
  }, [state.jobId])

  const generate = useCallback(async () => {
    if (!state.sourceKey || inFlight.current || state.phase === 'generating') return
    inFlight.current = true
    touched.current = true
    dispatch({ type: 'generating' })
    const requestId = crypto.randomUUID()
    const body = JSON.stringify({
      requestId, sourceKey: state.sourceKey, take: state.take, format: state.format,
      duration: state.duration, note: state.note.trim() || undefined, reading: state.reading,
    })
    const post = () => fetch('/api/video/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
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
  }, [state.sourceKey, state.phase, state.take, state.format, state.duration, state.note, state.reading])

  const nodeCost = nodesFor(state.duration)
  return { state, dispatch, setImage, clear, generate, nodeCost }
}

function neutral(): ImageReading {
  return {
    space: 'interior', subject: '', summary: '', label: 'Projeto', ambient: [], anchors: [],
    recommended: ['aproximar', 'deslizar', 'afastar'], reason: '', isTechnical: false, source: 'fallback',
  }
}

export type AnimarDispatch = ReturnType<typeof useAnimar>['dispatch']
