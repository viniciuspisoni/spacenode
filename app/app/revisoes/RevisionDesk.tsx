'use client'
/* eslint-disable @next/next/no-img-element -- signed project images must retain native coordinates for the selection overlay and print export. */
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { validPoints, type RevisionPlan, type Revision, type Point } from '@/lib/nodi/revisions/model'
import s from './desk.module.css'
import { printRevision } from './print'

type Asset = { id: string; ambient: string | null; output_url: string }
type Desk = { views: Revision[]; renders: Asset[]; people: Record<string, string>; team: string[]; studio: boolean; price: number }
const states = { draft: 'Em preparação', running: 'Em execução', failed: 'Precisa de ajuste', review: 'A conferir', approved: 'Aprovada', returned: 'Devolvida' }
async function request<T>(url: string, body?: object): Promise<T> {
  const res = await fetch(url, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Falha de conexão. Atualize para conferir o andamento.')
  return data as T
}
const endpoint = '/api/nodi/revisoes'
function Surface({ url, points, onChange }: { url: string; points: Point[]; onChange: (p: Point[]) => void }) {
  return <div className={s.selection}>
    <p>Marque o contorno da superfície, ponto a ponto.</p>
    <div className={s.frame}><img src={url} alt="Vista original para marcar a superfície" />
      <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-label="Seleção da superfície" onClick={e => {
        const box = e.currentTarget.getBoundingClientRect()
        if (points.length < 120) onChange([...points, [(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height]])
      }}>
        <polygon fill="#5ed6bd55" stroke="#89ffe6" strokeWidth="3" points={points.map(p => p.map(v => v * 1000).join(',')).join(' ')} />
        {points.map(([x, y], i) => <circle key={i} cx={x * 1000} cy={y * 1000} r="5" fill="white" stroke="#305a54" />)}
      </svg>
    </div>
    <button type="button" disabled={!points.length} onClick={() => onChange(points.slice(0, -1))}>Desfazer ponto</button>
  </div>
}
export function RevisionDesk({ group, initialRender }: { group: string; initialRender: string }) {
  const router = useRouter()
  const [data, setData] = useState<Desk | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const draftId = useRef('')
  const [label, setLabel] = useState('')
  const [brief, setBrief] = useState('')
  const [plan, setPlan] = useState<RevisionPlan | null>(null)
  const [shared, setShared] = useState(false)
  const [assetId, setAssetId] = useState(initialRender)
  const [points, setPoints] = useState<Point[]>([])
  const [edits, setEdits] = useState<Record<string, Point[]>>({})
  const query = new URLSearchParams()
  if (group) query.set('id', group)
  if (initialRender) query.set('render', initialRender)
  const url = endpoint + '?' + query
  const load = useCallback(async () => { setData(await request<Desk>(url)) }, [url])
  useEffect(() => {
    let active = true
    request<Desk>(url).then(next => { if (active) setData(next) })
      .catch(e => { if (active) setError(e.message) })
    return () => { active = false }
  }, [url])
  const running = data?.views.some(v => v.status === 'running')
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => { void load().catch(e => setError(e.message)) }, 6000)
    return () => clearInterval(timer)
  }, [running, load])
  const work = async (fn: () => Promise<void>) => {
    if (lock.current) return
    lock.current = true; setBusy(true); setError('')
    try { await fn() } catch (e) { setError(e instanceof Error ? e.message : 'Falha ao concluir.') }
    finally { lock.current = false; setBusy(false) }
  }
  const root = data?.views.find(v => v.id === group)
  const asset = data?.renders.find(a => a.id === assetId)
  const candidates = data?.renders.filter(a => !group || !data.views.some(v => v.render_id === a.id)) ?? []
  const remaining = data?.views.filter(v => v.proof_id && ['draft', 'failed'].includes(v.status) && validPoints(edits[v.id] ?? v.points)) ?? []
  const post = (payload: object) => request<{ id: string }>(endpoint, payload)
  const run = async (v: Revision) => {
    await post({ action: 'run', id: v.id, version: v.version, points: edits[v.id] ?? v.points, price: data?.price })
  }
  return <section className={s.desk} aria-label="Nodi Revisões">
    <div className={s.tools}><Link href="/app/history">← Histórico</Link>{group && <Link href="/app/revisoes">Todas as revisões</Link>}</div>
    <header><h1>{root?.label ?? 'Nodi Revisões'}</h1>{root && <p>{root.brief}</p>}</header>
    {error && <p role="alert" className={s.error}>{error} <button onClick={() => void work(load)}>Atualizar</button></p>}
    {!data && !error && <p role="status">Abrindo revisões…</p>}
    {data && <>
      {(!group || (root?.status === 'approved' && root.shared && data.studio)) && <section className={s.form}>
        <h2>{group ? 'Adicionar vista à revisão' : 'Nova revisão'}</h2>
        <label>Vista de origem<select value={assetId} onChange={e => { setAssetId(e.target.value); setPoints([]) }}>
          <option value="">Selecione uma imagem do histórico</option>
          {candidates.map((a, i) => <option key={a.id} value={a.id}>{a.ambient || 'Vista'} · {i + 1}</option>)}
        </select></label>
        {asset && <Surface url={asset.output_url} points={points} onChange={setPoints} />}
        <label>Nome da vista<input maxLength={100} placeholder="Cozinha · vista da bancada" value={label} onChange={e => setLabel(e.target.value)} /></label>
        {!group && <>
          <label>Pedido do cliente<textarea maxLength={1800} value={brief} onChange={e => { setBrief(e.target.value); setPlan(null) }} /></label>
          <button disabled={!brief.trim() || busy} onClick={() => void work(async () => {
            draftId.current ||= crypto.randomUUID()
            setPlan(await request<RevisionPlan>(endpoint, { action: 'plan', brief, draftId: draftId.current }))
          })}>
            Interpretar pedido</button>
          {plan?.question && <p role="status">{plan.question} Complemente o pedido acima.</p>}
          {plan && !plan.question && <>
            <label>Alterar<textarea value={plan.change} maxLength={700} onChange={e => setPlan({ ...plan, change: e.target.value })} /></label>
            <label>Preservar<textarea value={plan.preserve} maxLength={700} onChange={e => setPlan({ ...plan, preserve: e.target.value })} /></label>
          </>}
          {data.studio && <label className={s.check}><input type="checkbox" checked={shared} onChange={e => setShared(e.target.checked)} /> Revisão da equipe com múltiplas vistas</label>}
        </>}
        <button disabled={busy || !label.trim() || !asset || !validPoints(points) || (!group && (!plan?.change.trim() || !!plan.question))} onClick={() => void work(async () => {
          const item = await post({ action: 'create', draftId: draftId.current, proofId: group || null, renderId: assetId, label, brief, change: plan?.change, preserve: plan?.preserve, shared, points })
          if (group) { setAssetId(''); setLabel(''); setPoints([]); await load() } else router.push('/app/revisoes?id=' + item.id)
        })}>{group ? 'Adicionar ao lote' : 'Preparar prova'}</button>
      </section>}
      {group && root && <div className={s.tools}>
        <button disabled={busy} onClick={() => void work(() => printRevision(data.views, data.people))}>Exportar ficha em PDF</button>
        {remaining.length > 0 && <button disabled={busy} onClick={() => void work(async () => {
          try { for (const v of remaining) await run(v) } finally { await load() }
        })}>Executar {remaining.length} vista(s) · até {remaining.length * data.price} nodes</button>}
      </div>}
      {!group && <h2>Revisões recentes</h2>}
      {!group && !data.views.length && <p>Nenhuma revisão criada.</p>}
      {data.views.map(v => !group ?
        <Link key={v.id} href={'/app/revisoes?id=' + v.id} className={s.row}><strong>{v.label}</strong><span>{states[v.status]}</span></Link> :
        <article key={v.id} className={s.card}>
          <div className={s.row}><h2>{v.label}{v.version > 0 ? ' · v' + v.version : ''}</h2><strong>{states[v.status]}</strong></div>
          <p><b>Alterar</b> · {v.change_text}<br /><b>Preservar</b> · {v.preserve_text || 'Demais elementos da vista'}</p>
          {v.shared && data.studio && v.status !== 'approved' ?
            <label>Responsável<select value={v.assigned_to ?? v.creator} disabled={busy} onChange={e => {
              const member = e.target.value
              void work(async () => { await post({ action: 'assign', id: v.id, member }); await load() })
            }}>{data.team.map(m => <option key={m} value={m}>{data.people[m] ?? 'Equipe'}</option>)}</select></label>
            : <p>Responsável · {data.people[v.assigned_to ?? v.creator] ?? 'Equipe'}</p>}
          {['draft', 'failed', 'returned'].includes(v.status) && <div className={s.form}>
            <Surface url={v.source_url} points={edits[v.id] ?? v.points} onChange={p => setEdits({ ...edits, [v.id]: p })} />
            <button disabled={busy || !validPoints(edits[v.id] ?? v.points)} onClick={() => void work(async () => { await run(v); await load() })}>
              {v.status === 'returned' ? 'Gerar nova versão' : v.status === 'failed' ? 'Tentar novamente' : 'Confirmar e gerar'} · {data.price} nodes</button>
          </div>}
          {v.result_url && <div className={s.pair}>
            <figure><img src={v.source_url} alt="Vista original" /><figcaption>Antes</figcaption></figure>
            <figure><img src={v.result_url} alt="Vista revisada" /><figcaption>Depois · {v.nodes} nodes</figcaption></figure>
          </div>}
          {v.report && <p>{v.report}</p>}
          {v.status === 'review' && <div className={s.tools}>
            {(['approve', 'return'] as const).map(a => <button key={a} disabled={busy} onClick={() => void work(async () => { await post({ action: a, id: v.id, version: v.version }); await load() })}>
              {a === 'approve' ? 'Aprovar versão' : 'Devolver para ajuste'}</button>)}
          </div>}
          {v.decision_at && <p>Decisão interna · {data.people[v.approved_by ?? ''] ?? 'Equipe'} · {new Date(v.decision_at).toLocaleString('pt-BR')}</p>}
        </article>)}
    </>}
    {busy && <p role="status">Processando…</p>}
  </section>
}
