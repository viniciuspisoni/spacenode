import { describe, expect, it } from 'vitest'
import { brtDate, computeRetrospectiva, isRetroLive, retroStart, spread, type RetroRow } from '@/lib/retrospectiva'

const row = (created_at: string, ambient: string | null = 'interior', cost_credits: number | null = 10, output_url: string | null = `https://cdn/${created_at}.jpg`): RetroRow =>
  ({ created_at, ambient, cost_credits, output_url })

describe('retrospectiva', () => {
  it('usa o dia de Brasília: 01h UTC ainda é o dia anterior', () => {
    expect(brtDate('2026-09-24T01:30:00.000Z')).toBe('2026-09-23')
    expect(brtDate('2026-09-24T03:00:00.000Z')).toBe('2026-09-24')
    expect(retroStart(2026)).toBe('2026-01-01T03:00:00.000Z')
  })

  it('some do dashboard em 1º de fevereiro de 2027, 00h de Brasília', () => {
    expect(isRetroLive(Date.parse('2027-02-01T02:59:59.000Z'))).toBe(true)
    expect(isRetroLive(Date.parse('2027-02-01T03:00:00.000Z'))).toBe(false)
  })

  it('conta ferramentas, meses, dia recorde e nodes só dentro do ano', () => {
    const rows = [
      row('2025-12-31T12:00:00.000Z'), // ano anterior: fora
      row('2026-01-01T02:00:00.000Z'), // ainda 31/12/2025 em Brasília: fora
      row('2026-07-10T15:00:00.000Z', 'interior', 8),
      row('2026-09-23T15:00:00.000Z', 'exterior', 20),
      row('2026-09-23T18:00:00.000Z', 'upscale', 10),
      row('2026-09-24T01:00:00.000Z', 'video', 40, 'https://cdn/v.mp4'), // 23/09 em Brasília
      row('2026-12-02T15:00:00.000Z', 'interior', null),
      row('2026-12-03T15:00:00.000Z', 'moodboard · sala', 6), // Apresentar: conta, mas não vai pro mosaico
    ]
    const r = computeRetrospectiva(rows, rows[0])
    expect(r.total).toBe(6)
    expect(r.nodes).toBe(84)
    expect(r.tools).toEqual({ renderizar: 3, ampliar: 1, animar: 1, apresentar: 1 })
    expect(r.months[8]).toBe(3)
    expect(r.topMonth).toBe(8)
    expect(r.topDay).toEqual({ date: '2026-09-23', count: 3 })
    // Mosaico sem Ampliar nem vídeo, em ordem.
    expect(r.mosaic).toEqual([
      'https://cdn/2026-07-10T15:00:00.000Z.jpg',
      'https://cdn/2026-09-23T15:00:00.000Z.jpg',
      'https://cdn/2026-12-02T15:00:00.000Z.jpg',
    ])
    expect(r.first?.created_at).toBe('2025-12-31T12:00:00.000Z')
  })

  it('empate de mês fica com o mais recente; ano vazio não inventa nada', () => {
    const r = computeRetrospectiva([row('2026-03-01T15:00:00.000Z'), row('2026-05-01T15:00:00.000Z')], null)
    expect(r.topMonth).toBe(4)
    const empty = computeRetrospectiva([], null)
    expect(empty).toMatchObject({ total: 0, nodes: 0, topMonth: null, topDay: null, first: null, mosaic: [] })
  })

  it('primeira imagem que não dá para mostrar (vídeo, Ampliar, sem saída) não vira capa', () => {
    expect(computeRetrospectiva([], row('2026-02-01T15:00:00.000Z', 'video')).first).toBeNull()
    expect(computeRetrospectiva([], row('2026-02-01T15:00:00.000Z', 'upscale')).first).toBeNull()
    expect(computeRetrospectiva([], row('2026-02-01T15:00:00.000Z', 'prancha · carrossel')).first).toBeNull()
    expect(computeRetrospectiva([], row('2026-02-01T15:00:00.000Z', 'interior', 8, null)).first).toBeNull()
  })

  it('espalha o mosaico pelo ano com o primeiro e o último', () => {
    const items = Array.from({ length: 30 }, (_, i) => i)
    const out = spread(items, 9)
    expect(out).toHaveLength(9)
    expect(out[0]).toBe(0)
    expect(out[8]).toBe(29)
    expect(spread([1, 2], 9)).toEqual([1, 2])
  })
})
