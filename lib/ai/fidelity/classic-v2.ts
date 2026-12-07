// Clássicos 2.0 — chaves do pipeline novo dos motores clássicos (Vega, Pulsar,
// Quasar, Orion). Os nomes e os modelos não mudam; muda o que vem antes e depois
// da geração, na estrutura do 3.0 (leitura → geração → conferência):
//
//   • trava de cor e acabamento por superfície, medida nos pixels do print
//     (lib/ai/fidelity/surface-lock);
//   • correção de exposição depois da geração (a mesma do 3.0, lib/render3/exposure);
//   • medida por superfície no render, gravada no generation_log (sombra).
//
// A medida no render NÃO decide nada. Houve um modo 'enforce' (refazer a
// tentativa com a superfície que fugiu nomeada); foi tirado em 03/12/2026
// porque, nos 224 renders rotulados do bench (tests/bench3), nenhum limiar
// separou render aprovado de reprovado: com qualquer corte a fração acusada
// ficou igual nos dois grupos (ex.: ΔE>30 → 49% dos aprovados, 53% dos
// reprovados). Refazer por ela seria pagar outra geração por ruído.
//
// Tudo desligado sem env. Ordem de ligar: CLASSIC_V2_ENGINES num motor, escopo
// 'staff' (só a equipe); com o A/B aprovado, CLASSIC_V2_SCOPE=all.
//
//   CLASSIC_V2_ENGINES  ''  (desligado) | 'all' | lista: 'vega,pulsar,quasar,orion'
//   CLASSIC_V2_SCOPE    'staff' (padrão) | 'all'
//   CLASSIC_V2_GATE     'shadow' (padrão: mede no render e grava) | 'off' (não mede)

import type { EngineId } from '@/lib/engines'

export type ClassicEngine = EngineId | 'orion'
export type ClassicV2Gate = 'shadow' | 'off'

export function classicV2Engines(): Set<ClassicEngine> {
  const raw = (process.env.CLASSIC_V2_ENGINES ?? '').trim().toLowerCase()
  if (!raw) return new Set()
  if (raw === 'all' || raw === '1') return new Set<ClassicEngine>(['vega', 'pulsar', 'quasar', 'orion'])
  const valid = new Set<ClassicEngine>(['vega', 'pulsar', 'quasar', 'orion'])
  return new Set(raw.split(',').map(s => s.trim()).filter((s): s is ClassicEngine => valid.has(s as ClassicEngine)))
}

export function classicV2Scope(): 'staff' | 'all' {
  return process.env.CLASSIC_V2_SCOPE?.trim().toLowerCase() === 'all' ? 'all' : 'staff'
}

export function classicV2Gate(): ClassicV2Gate {
  return process.env.CLASSIC_V2_GATE?.trim().toLowerCase() === 'off' ? 'off' : 'shadow'
}

/** O pipeline novo vale para este motor e este usuário? `isStaff` só é consultado no escopo 'staff'. */
export async function classicV2Active(engine: ClassicEngine, isStaff: () => Promise<boolean>): Promise<boolean> {
  if (!classicV2Engines().has(engine)) return false
  if (classicV2Scope() === 'all') return true
  return isStaff()
}
