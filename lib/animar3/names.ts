// Animar 3.0 · nomes dos motores. Client-safe: só texto, nenhum endpoint.
//
// Batizados pelo dono em 07/12/2026 ("pode usar os nomes dos motores"), no
// padrão do Renderizar 3.0: nome de estrela + "3.0". O id interno (polaris,
// capella) é o que fica gravado: `animar3-<id>` vai em video_jobs.model_id
// (que vira renders.style) e em video_type, e é por ele que o Histórico, a
// galeria e o Nodi acham o nome. Mudar um nome aqui muda em todo lugar.

export type Animar3EngineId = 'polaris' | 'capella'

export const ANIMAR3_ENGINE_NAMES: Record<Animar3EngineId, string> = {
  polaris: 'Polaris 3.0',
  capella: 'Capella 3.0',
}

/** Id de produto gravado no job e no render: `animar3-<motor>`. */
export function animar3ProductId(id: Animar3EngineId): string {
  return `animar3-${id}`
}

/** `animar3-<motor>` → nome do motor. */
export const ANIMAR3_TYPE_LABELS: Record<string, string> = Object.fromEntries(
  (Object.keys(ANIMAR3_ENGINE_NAMES) as Animar3EngineId[])
    .map(id => [animar3ProductId(id), ANIMAR3_ENGINE_NAMES[id]]),
)
