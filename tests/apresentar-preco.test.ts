import { describe, expect, it } from 'vitest'
import { APRESENTAR_TOOLS } from '@/lib/apresentar/config'
import { getNodesCost } from '@/lib/engines'

// A rota da Planta e a da Isométrica cobram getNodesCost(engine, resolution).
// A tela, o hub do Apresentar e o catálogo do plugin mostram tool.nodes. Os
// dois têm de ser o mesmo número: com 20 escrito à mão, as telas seguiram
// dizendo 20 depois que o Vega 2K foi a 30, e cobravam 30.
describe('preço das ferramentas do Apresentar', () => {
  it('ferramenta com motor mostra o que a rota cobra', () => {
    const comMotor = Object.values(APRESENTAR_TOOLS).filter(t => t.engine && t.resolution)
    expect(comMotor.map(t => t.id).sort()).toEqual(['humanized_plan', 'isometric'])
    for (const t of comMotor) {
      expect(t.nodes, t.id).toBe(getNodesCost(t.engine!, t.resolution!))
    }
  })
})
