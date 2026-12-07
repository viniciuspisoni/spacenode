// Eventos de janela do Nodi: o detail vem de fora do painel, então só passa
// id de entrada da base e título curto.

import { describe, expect, it } from 'vitest'
import { readOpenDetail } from '@/lib/nodi/events'

const event = (detail: unknown) => ({ detail }) as unknown as Event

describe('readOpenDetail', () => {
  it('aceita id da base e título curto', () => {
    expect(readOpenDetail(event({ kbId: 'renderizar-como', title: 'Como renderizo a partir do meu modelo?' })))
      .toEqual({ kbId: 'renderizar-como', title: 'Como renderizo a partir do meu modelo?' })
  })

  it('sem detail, só abre o painel', () => {
    expect(readOpenDetail(event(undefined))).toEqual({})
    expect(readOpenDetail(event('renderizar-como'))).toEqual({})
  })

  it('descarta id fora do formato e título longo', () => {
    expect(readOpenDetail(event({ kbId: '<script>', title: 'x'.repeat(121) }))).toEqual({})
    expect(readOpenDetail(event({ kbId: 42 }))).toEqual({})
  })
})
