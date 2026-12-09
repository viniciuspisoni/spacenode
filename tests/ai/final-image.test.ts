import { describe, expect, it } from 'vitest'
import { finalImagePart } from '@/lib/ai/google/final-image'

type P = { thought?: boolean; text?: string; inlineData?: { data?: string; mimeType?: string } }
const img = (id: string, thought?: boolean): P => ({ thought, inlineData: { data: id, mimeType: 'image/png' } })
const txt = (text: string, thought?: boolean): P => ({ thought, text })

describe('finalImagePart', () => {
  it('pula o rascunho do raciocínio e devolve a imagem final (resposta real do NB 2.1, 09/12)', () => {
    const parts = [txt('Refining', true), img('rascunho-922x1152', true), txt('Enhancing', true), img('final-1844x2304')]
    expect(finalImagePart(parts)?.inlineData?.data).toBe('final-1844x2304')
  })

  it('resposta sem raciocínio: a única imagem', () => {
    expect(finalImagePart([txt('ok'), img('unica')])?.inlineData?.data).toBe('unica')
  })

  it('várias imagens finais: a última', () => {
    expect(finalImagePart([img('a'), img('b')])?.inlineData?.data).toBe('b')
  })

  it('todas marcadas como raciocínio: a última, sem falhar', () => {
    expect(finalImagePart([img('r1', true), img('r2', true)])?.inlineData?.data).toBe('r2')
  })

  it('sem imagem: undefined', () => {
    expect(finalImagePart([txt('só texto')])).toBeUndefined()
    expect(finalImagePart([])).toBeUndefined()
    expect(finalImagePart(undefined)).toBeUndefined()
    expect(finalImagePart([{ inlineData: { data: '' } }])).toBeUndefined()
  })
})
