import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { parsePlan, tierFor, validPoints, visibleRevision } from '@/lib/nodi/revisions/model'

describe('Nodi Revisões', () => {
  it('habilita os planos somente pelas respectivas flags', () => {
    expect(tierFor('essence', true, true)).toBeNull()
    expect(tierFor('pro', false, true)).toBeNull()
    expect(tierFor('studio', true, false)).toBe('pro')
    expect(tierFor('studio', false, true)).toBe('studio')
    expect(tierFor('studio', false, false)).toBeNull()
  })
  it('isola projetos privados e escritórios inclusive para o próprio criador', () => {
    const row = { workspace_id: 'A', creator: 'maria', shared: true }
    expect(visibleRevision(row, 'sol', 'A', true)).toBe(true)
    expect(visibleRevision(row, 'sol', 'B', true)).toBe(false)
    expect(visibleRevision(row, 'maria', 'B', true)).toBe(false)
    expect(visibleRevision(row, 'sol', 'A', false)).toBe(false)
    expect(visibleRevision({ ...row, shared: false }, 'sol', 'A', true)).toBe(false)
  })
  it('aceita contorno parcial e rejeita seleções vazias, inteiras ou fora da vista', () => {
    expect(validPoints([[0, 0], [.8, 0], [.8, .6]])).toBe(true)
    for (const points of [[], [[0, 0], [.2, .2], [.3, .3]], [[0, 0], [1, 0], [1, 1], [0, 1]], [[NaN, 0], [1, 1], [1, 0]]]) expect(validPoints(points)).toBe(false)
  })
  it('mantém alteração e decisões protegidas separadas e permite uma pergunta', () => {
    const plan = { change: 'Portas inferiores em freijó', preserve: 'Bancada, piso e armários superiores', question: '' }
    expect(parsePlan(JSON.stringify(plan))).toEqual(plan)
    expect(parsePlan('{"question":"Quais portas?"}').question).toBe('Quais portas?')
    expect(() => parsePlan('{}')).toThrow()
  })
})
describe('Migração e concorrência contra Postgres', () => {
  let db: PGlite
  const workspace = randomUUID(), user = randomUUID(), proof = randomUUID(), render = randomUUID()
  beforeAll(async () => {
    db = new PGlite()
    await db.exec('create schema auth; create role anon; create role authenticated; create role service_role; create table auth.users(id uuid primary key); create table workspaces(id uuid primary key); create table renders(id uuid primary key);')
    await db.exec('create table api_cost_events(id uuid primary key, real_usd numeric, estimated_usd numeric)')
    await db.exec(readFileSync('supabase/migrations/20261201152000_nodi_revisoes.sql', 'utf8'))
    await db.query('insert into auth.users values ($1)', [user])
    await db.query('insert into workspaces values ($1)', [workspace])
    await db.query('insert into renders values ($1)', [render])
    await db.query("insert into nodi_revision_views(id,workspace_id,creator,shared,render_id,label,source_url,brief,change_text,preserve_text) values($1,$2,$3,true,$4,'Vista','base','Pedido','Freijó','Bancada')", [proof, workspace, user, render])
  })
  afterAll(async () => { await db?.close() })
  it('bloqueia acesso direto à tabela por usuário autenticado', async () => {
    await db.exec('set role authenticated')
    try { await expect(db.query('select * from nodi_revision_views')).rejects.toThrow(/permission denied/i) }
    finally { await db.exec('reset role') }
  })
  it('um duplo clique cria uma execução; uma vista com falha pode repetir preservando a prova', async () => {
    const claim = (id: string, from: string, version: number) => db.query("update nodi_revision_views set status='running',executor=$1,attempt_id=$2,version=version+1 where id=$3 and status=$4 and version=$5 returning id", [user, randomUUID(), id, from, version])
    const locks = await Promise.all([claim(proof, 'draft', 0), claim(proof, 'draft', 0)])
    expect(locks.flatMap(r => r.rows)).toHaveLength(1)
    await db.query("update nodi_revision_views set status='approved',result_url='proof',nodes=18,approved_by=$1,decision_at=now() where id=$2", [user, proof])
    const other = randomUUID(), otherRender = randomUUID()
    await db.query('insert into renders values ($1)', [otherRender])
    await db.query("insert into nodi_revision_views(id,proof_id,workspace_id,creator,shared,render_id,label,source_url,brief,change_text,preserve_text) values($1,$2,$3,$4,true,$5,'Lateral','base2','Pedido','Freijó','Bancada')", [other, proof, workspace, user, otherRender])
    await claim(other, 'draft', 0)
    await db.query("update nodi_revision_views set status='failed' where id=$1", [other])
    expect((await claim(other, 'failed', 1)).rows).toHaveLength(1)
    expect((await claim(other, 'failed', 1)).rows).toHaveLength(0)
    expect((await db.query('select status,nodes,result_url from nodi_revision_views where id=$1', [proof])).rows).toEqual([{ status: 'approved', nodes: 18, result_url: 'proof' }])
    expect((await db.query('select status,version from nodi_revision_attempts where view_id=$1 order by version', [other])).rows).toEqual([{ status: 'failed', version: 1 }, { status: 'running', version: 2 }])
  })
})
