import { fal } from '@fal-ai/client'

function configure() {
  if (!process.env.FAL_KEY) throw new Error('FAL_KEY não configurada')
  fal.config({ credentials: process.env.FAL_KEY })
}

export function extractVideoUrl(data: unknown): string | null {
  const d = data as Record<string, unknown> | null
  const video = d?.video as Record<string, unknown> | undefined
  if (video && typeof video.url === 'string') return video.url
  if (typeof d?.video_url === 'string') return d.video_url
  const videos = d?.videos as Array<Record<string, unknown>> | undefined
  if (Array.isArray(videos) && typeof videos[0]?.url === 'string') return videos[0].url as string
  return null
}

export async function uploadToProvider(buffer: Buffer, name: string, mime: string): Promise<string> {
  configure()
  return fal.storage.upload(new File([new Uint8Array(buffer)], name, { type: mime }))
}

export async function submitVideoTask(endpoint: string, input: Record<string, unknown>) {
  configure()
  const { request_id } = await fal.queue.submit(endpoint, { input })
  if (!request_id) throw new Error('Fal não retornou request_id')
  return { endpoint, requestId: request_id }
}

export async function getVideoTask(endpoint: string, requestId: string): Promise<
  { status: 'processing' } | { status: 'completed'; outputUrl: string } | { status: 'failed'; message: string }
> {
  configure()
  let status: Awaited<ReturnType<typeof fal.queue.status>>
  try {
    status = await fal.queue.status(endpoint, { requestId, logs: false })
  } catch (error) {
    const e = error as { status?: number; message?: string }
    if (e.status && [400, 401, 403, 422].includes(e.status)) {
      return { status: 'failed', message: e.message ?? 'Geração recusada pelo provider' }
    }
    throw error
  }
  if (status.status === 'IN_QUEUE' || status.status === 'IN_PROGRESS') return { status: 'processing' }
  try {
    const { data } = await fal.queue.result(endpoint, { requestId })
    const outputUrl = extractVideoUrl(data)
    if (!outputUrl) return { status: 'failed', message: 'Motor não retornou um vídeo' }
    return { status: 'completed', outputUrl }
  } catch (error) {
    const e = error as { status?: number; message?: string }
    // Rede, 404 temporário após COMPLETED, rate limit e 5xx: poll novamente.
    if (!e.status || e.status === 404 || e.status === 429 || e.status >= 500) throw error
    return { status: 'failed', message: e.message ?? 'Geração recusada pelo provider' }
  }
}
