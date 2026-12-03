import { describe, expect, it } from 'vitest'
import { parseReadProjectType } from '@/lib/render/read-type'

describe('leitura de interior/exterior do clássico', () => {
  it('aceita só interior ou exterior', () => {
    expect(parseReadProjectType('{"projectType":"interior"}')).toBe('interior')
    expect(parseReadProjectType('{"projectType":"exterior"}')).toBe('exterior')
  })

  it('aguenta o JSON cercado por ```json, que o Flash às vezes devolve', () => {
    expect(parseReadProjectType('```json\n{"projectType": "exterior"}\n```')).toBe('exterior')
  })

  it('qualquer outra coisa vira unknown (a tela não troca)', () => {
    expect(parseReadProjectType('{"projectType":"unknown"}')).toBe('unknown')
    expect(parseReadProjectType('{"projectType":"Interior"}')).toBe('unknown')
    expect(parseReadProjectType('{}')).toBe('unknown')
    expect(parseReadProjectType('não é json')).toBe('unknown')
  })
})
