import { describe, expect, it } from 'vitest'
import { pickNodiV2Tier } from '@/lib/nodi/v2/routing'

describe('pickNodiV2Tier: Luna para conversa, Sol para planejar', () => {
  it.each([
    'Preciso apresentar esse projeto pro cliente na sexta: três imagens e um vídeo curto. Me ajuda a planejar?',
    'Monte um plano de apresentação para a reunião de segunda',
    'Faz um cronograma das imagens do condomínio',
    'quero um roteiro de entrega para o cliente',
    'Me dá uma segunda opinião sobre esse render',
    'Planejamento das vistas do projeto, por favor',
  ])('cérebro: %s', msg => {
    expect(pickNodiV2Tier(msg)).toBe('brain')
  })

  it.each([
    'Qual plano tem 4K?',
    'Quero mudar de plano',
    'O plano Studio vale a pena?',
    'Como funciona o Ampliar?',
    'Essa imagem ficou com o piso errado, o que houve?',
    'oi',
  ])('rápido: %s', msg => {
    expect(pickNodiV2Tier(msg)).toBe('fast')
  })
})
