import { AsyncLocalStorage } from 'node:async_hooks'
import { createAdminClient } from '@/lib/supabase/admin'
type Scope = { revisionId: string; userId: string; stage: 'plan' | 'edit' | 'review'; attemptId?: string }
const active = new AsyncLocalStorage<Scope>()
export const withRevisionUsage = <T>(scope: Scope, call: () => Promise<T>) => active.run(scope, call)

/** An invoice can settle an event later. Never turn missing usage into a zero-dollar charge. */
export async function recordRevisionUsage(event: {
  provider: string; endpoint: string; request_id?: string | null; cost_event_id?: string
  estimated_usd?: number | null; input_tokens?: number; output_tokens?: number; status: 'completed' | 'failed'
}) {
  const scope = active.getStore()
  if (!scope) return
  try {
    const { error } = await createAdminClient().from('nodi_revision_usage').insert({
      revision_id: scope.revisionId, actor: scope.userId, stage: scope.stage, attempt_id: scope.attemptId ?? null, ...event
    })
    if (error) console.warn('[nodi-revisoes] medição indisponível', error.code)
  } catch { console.warn('[nodi-revisoes] medição indisponível') }
}
