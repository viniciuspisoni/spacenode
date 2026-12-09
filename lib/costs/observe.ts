import { randomUUID } from 'node:crypto'
import { after } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { amount } from './aggregate'
import { normalizeProvider } from './catalog'
import type { CostEvent } from './types'

export function costModule(context: string) {
  if (context.startsWith('generate') || context.startsWith('render3')) return 'Renderizar'
  if (/upscale|ampliar/.test(context)) return 'Ampliar'
  if (/edit|retocar|finaliz/.test(context)) return 'Editar'
  if (/apresentar|humanized|moodboard|board|plan3/.test(context)) return 'Apresentar'
  if (/video|veo|animar/.test(context)) return 'Animar'
  if (/3d|meshy/.test(context)) return 'Blocos 3D'
  return 'Visão e briefing'
}
/** How long after() waits for a call, counted from its start. A call that never
 * settles used to hold the function until maxDuration: on 2026-12-09 Vertex
 * hung for up to 301 s and /api/generate ended in "Task timed out after 360
 * seconds". Past this cap the event is stored as 'failed' with no price — the
 * provider may still bill it (check the invoice). 240 s is the longest budget
 * of a legitimate call (Orion, ORION_DEFAULT_TIMEOUT_MS) and still ends a call
 * that starts early in a 300 s route before maxDuration. */
export const OBSERVE_MAX_WAIT_MS = 240_000

/** Register after() before a call settles, including losing hedge branches.
 * Delivery returns the original promise without awaiting database telemetry. */
export function observeApiCall<T>(metadata: { provider: string; endpoint: string; context: string }, call: () => Promise<T>, measure?: (value: T) => { requestId?: string | null; usd?: number | null }): Promise<T> {
  const start = Date.now(), id = randomUUID(), pending = call()
  const failed = (): CostEvent => ({ id, created_at: new Date(start).toISOString(), module: costModule(metadata.context), provider: normalizeProvider(metadata.provider), endpoint: metadata.endpoint, request_id: null, status: 'failed', estimated_usd: null, real_usd: null, duration_ms: Date.now() - start })
  const observation: Promise<CostEvent> = pending.then(value => {
    let measured: { requestId?: string | null; usd?: number | null } = {}
    try { measured = measure?.(value) ?? {} } catch { /* telemetry must not fail delivery */ }
    return { id, created_at: new Date(start).toISOString(), module: costModule(metadata.context), provider: normalizeProvider(metadata.provider), endpoint: metadata.endpoint, request_id: measured.requestId ?? null, status: 'completed', estimated_usd: amount(measured.usd), real_usd: null, duration_ms: Date.now() - start }
  }, failed)
  try {
    after(async () => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const capped = new Promise<CostEvent>(resolve => { timer = setTimeout(() => resolve(failed()), Math.max(0, start + OBSERVE_MAX_WAIT_MS - Date.now())) })
      const event = await Promise.race([observation, capped])
      clearTimeout(timer)
      if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.NEXT_PUBLIC_SUPABASE_URL) return
      try { const { error } = await createAdminClient().from('api_cost_events').insert(event); if (error) console.warn(`[costs] event not persisted: ${error.code}`) }
      catch { console.warn('[costs] event persistence unavailable') }
    })
  } catch { /* preserve behavior outside a Next request */ }
  return pending
}
