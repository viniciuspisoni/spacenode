export type Point = [number, number]
export type RevisionPlan = { change: string; preserve: string; question: string }
export type Revision = {
  id: string; proof_id: string | null; render_id: string; label: string; source_url: string
  status: 'draft' | 'running' | 'failed' | 'review' | 'approved' | 'returned'
  shared: boolean; brief: string; change_text: string; preserve_text: string; points: Point[]
  result_url: string | null; report: string | null; nodes: number; creator: string
  executor: string | null; assigned_to: string | null; approved_by: string | null; decision_at: string | null; created_at: string; version: number
}
export function tierFor(plan: string, pro: boolean, studio: boolean) {
  if (plan === 'studio' && studio) return 'studio'
  if ((plan === 'pro' || plan === 'studio') && pro) return 'pro'
  return null
}
export function visibleRevision(row: { workspace_id: string; creator: string; shared: boolean },
  user: string, workspace: string, studio: boolean) {
  return row.workspace_id === workspace && (row.creator === user || (studio && row.shared))
}
export function validPoints(input: unknown): input is Point[] {
  if (!Array.isArray(input) || input.length < 3 || input.length > 120) return false
  if (!input.every(p => Array.isArray(p) && p.length === 2 && p.every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1))) return false
  const twiceArea = input.reduce((sum, p, i) => {
    const next = input[(i + 1) % input.length]
    return sum + p[0] * next[1] - next[0] * p[1]
  }, 0)
  return Math.abs(twiceArea) > 0.0001 && Math.abs(twiceArea) < 1.96
}
export function wording(value: unknown, max: number) {
  return typeof value === 'string' && value.trim().length <= max ? value.trim() : ''
}
export function parsePlan(raw: string): RevisionPlan {
  const p = JSON.parse(raw)
  const result = { change: wording(p.change, 700), preserve: wording(p.preserve, 700), question: wording(p.question, 400) }
  if (!result.change && !result.question) throw new Error('Proposta incompleta')
  return result
}
