import { describe, expect, it } from 'vitest'
import { loadProjectFolders, resolveProjectFolder } from '@/lib/beta-feedback/folders'

// Banco falso em memória: filtra de verdade (eq, in, not is null, gte), ordena e
// conta, para conferir quais pastas cada pessoa enxerga.
type Row = Record<string, unknown>
function fakeAdmin(tables: Record<string, Row[]>) {
  return {
    from(table: string) {
      let rows = [...(tables[table] ?? [])]
      let head = false
      const b: Record<string, unknown> = {}
      b.select = (_cols?: string, opts?: { head?: boolean }) => { head = !!opts?.head; return b }
      b.eq = (col: string, v: unknown) => { rows = rows.filter(r => r[col] === v); return b }
      b.in = (col: string, vs: unknown[]) => { rows = rows.filter(r => vs.includes(r[col])); return b }
      b.not = (col: string, op: string, v: unknown) => { if (op === 'is' && v === null) rows = rows.filter(r => r[col] != null); return b }
      b.gte = (col: string, v: string) => { rows = rows.filter(r => String(r[col]) >= v); return b }
      b.order = (col: string, opts?: { ascending?: boolean }) => {
        const dir = opts?.ascending === false ? -1 : 1
        rows.sort((x, y) => String(x[col]).localeCompare(String(y[col])) * dir)
        return b
      }
      b.limit = () => b
      b.maybeSingle = () => Promise.resolve({ data: rows[0] ?? null, error: null })
      b.then = (ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) =>
        Promise.resolve(head ? { data: null, count: rows.length, error: null } : { data: rows, error: null }).then(ok, ko)
      return b
    },
  } as never
}

const DAY = 24 * 60 * 60 * 1000
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString()

// Equipe w1: Ana (u1, quem responde), Bia (u2, quem organiza as pastas) e Caio
// (u3, saiu da equipe). Dani (u4) é de outra equipe.
const db = () => ({
  workspace_members: [
    { workspace_id: 'w1', user_id: 'u1', status: 'active' },
    { workspace_id: 'w1', user_id: 'u2', status: 'active' },
    { workspace_id: 'w1', user_id: 'u3', status: 'removed' },
    { workspace_id: 'w2', user_id: 'u4', status: 'active' },
  ],
  profiles: [
    { id: 'u1', full_name: 'Ana Souza' },
    { id: 'u2', full_name: '  Bia   Lima ' },
    { id: 'u3', full_name: 'Caio Reis' },
    { id: 'u4', full_name: 'Dani Rocha' },
  ],
  render_folders: [
    { id: 'f-ana', name: 'Casa Ana', parent_id: null, user_id: 'u1', created_at: '2026-12-01' },
    { id: 'f-bia', name: 'Casa do Lago', parent_id: null, user_id: 'u2', created_at: '2026-12-02' },
    { id: 'f-bia-coz', name: 'Cozinha', parent_id: 'f-bia', user_id: 'u2', created_at: '2026-12-03' },
    { id: 'f-bia-velha', name: 'Loja', parent_id: null, user_id: 'u2', created_at: '2026-11-01' },
    { id: 'f-caio', name: 'Caio', parent_id: null, user_id: 'u3', created_at: '2026-12-04' },
    { id: 'f-dani', name: 'Dani', parent_id: null, user_id: 'u4', created_at: '2026-12-05' },
  ],
  renders: [
    { user_id: 'u2', folder_id: 'f-bia-coz', status: 'completed', created_at: ago(1) },
    { user_id: 'u2', folder_id: 'f-bia-coz', status: 'completed', created_at: ago(2) },
    { user_id: 'u2', folder_id: 'f-bia-coz', status: 'failed', created_at: ago(2) },
    { user_id: 'u2', folder_id: 'f-bia-velha', status: 'completed', created_at: ago(40) },
    { user_id: 'u1', folder_id: 'f-ana', status: 'completed', created_at: ago(3) },
    { user_id: 'u4', folder_id: 'f-dani', status: 'completed', created_at: ago(1) },
  ],
})

describe('pastas do check-in', () => {
  it('sozinha: só as pastas da própria pessoa, sem dono', async () => {
    const folders = await loadProjectFolders(fakeAdmin(db()), 'u1', 14)
    expect(folders).toEqual([{ id: 'f-ana', name: 'Casa Ana', imagesPeriod: 1, owner: null }])
  })

  it('pela equipe: as pastas de todos os membros ativos, com o primeiro nome de quem é', async () => {
    const folders = await loadProjectFolders(fakeAdmin(db()), 'u1', 14, 'w1')
    expect(folders).toEqual([
      { id: 'f-bia-coz', name: 'Casa do Lago / Cozinha', imagesPeriod: 2, owner: 'Bia' },
      { id: 'f-ana', name: 'Casa Ana', imagesPeriod: 1, owner: null },
      { id: 'f-bia', name: 'Casa do Lago', imagesPeriod: 0, owner: 'Bia' },
      { id: 'f-bia-velha', name: 'Loja', imagesPeriod: 0, owner: 'Bia' },
    ])
    // Quem saiu da equipe e quem é de outra equipe ficam de fora.
    expect(folders.map(f => f.id)).not.toContain('f-caio')
    expect(folders.map(f => f.id)).not.toContain('f-dani')
  })

  it('no empate, as pastas da própria pessoa vêm antes das da equipe', async () => {
    const tables = db()
    tables.renders = []
    const folders = await loadProjectFolders(fakeAdmin(tables), 'u1', 14, 'w1')
    expect(folders[0]).toMatchObject({ id: 'f-ana', owner: null })
  })

  it('a pasta enviada precisa ser da pessoa ou, pela equipe, de um membro ativo', async () => {
    const admin = fakeAdmin(db())
    expect(await resolveProjectFolder(admin, 'u1', 'f-ana', 14)).toMatchObject({ id: 'f-ana', imagesPeriod: 1, imagesTotal: 1 })
    // Pasta da colega: só vale respondendo pela equipe.
    expect(await resolveProjectFolder(admin, 'u1', 'f-bia-coz', 14)).toBeNull()
    expect(await resolveProjectFolder(admin, 'u1', 'f-bia-coz', 14, 'w1'))
      .toEqual({ id: 'f-bia-coz', name: 'Casa do Lago / Cozinha', imagesPeriod: 2, imagesTotal: 2 })
    // Quem saiu da equipe, outra equipe e pasta que não existe: recusadas.
    expect(await resolveProjectFolder(admin, 'u1', 'f-caio', 14, 'w1')).toBeNull()
    expect(await resolveProjectFolder(admin, 'u1', 'f-dani', 14, 'w1')).toBeNull()
    expect(await resolveProjectFolder(admin, 'u1', 'nao-existe', 14, 'w1')).toBeNull()
  })
})
