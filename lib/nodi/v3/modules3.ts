// ── Renderizar 3.0 e Ampliar 3.0 no Nodi: nomes, configurações e custo ───────
//
// O modelo fala do jeito do usuário ("Rigel 3.0", "quasar 3.0", "4x",
// "entardecer"); aqui isso vira o id e o valor que a rota do módulo aceita.
// Custo sempre das tabelas do próprio módulo (lib/render3/config,
// lib/upscale3/config): mudou o preço lá, muda a proposta do Nodi.
//
// Cuidado com o Quasar: "Quasar 3.0" é o motor 3.0 de id interno 'altair';
// "quasar" sozinho continua sendo o Quasar do Renderizar clássico.

import { quasar35FlagOn } from '@/lib/render3/access'
import { RENDER3_DEFAULT_ENGINE, RENDER3_ENGINES, RENDER3_ENGINE_ORDER, render3EngineOrder, render3Nodes, type Render3EngineId } from '@/lib/render3/config'
import { RENDER3_LIGHTS, type Render3Light } from '@/lib/render3/prompt'
import { UPSCALE3_NODES } from '@/lib/upscale3/config'
import type { Upscale3Factor } from '@/lib/upscale3/scale'

/** Minúsculas, sem acento, só letras e números ("Quasar 3.0" → "quasar30"). */
const norm = (v: string) => v.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '')

/** Motor do Renderizar 3.0 pelo id ou pelo nome. null = não é motor 3.0. */
export function resolveRender3Engine(raw: unknown): Render3EngineId | null {
  if (typeof raw !== 'string') return null
  const n = norm(raw)
  if (!n) return null
  // O Quasar 3.0 segue entendido com o Quasar 3.5 no lugar dele: a rota aceita os dois.
  const ids: readonly Render3EngineId[] = quasar35FlagOn() ? [...RENDER3_ENGINE_ORDER, 'quasar35'] : RENDER3_ENGINE_ORDER
  for (const id of ids) {
    const name = norm(RENDER3_ENGINES[id].name)
    if (n === id || n === `${id}30` || n === `${id}3` || n === name || n === name.replace(/0$/, '')) return id
  }
  return null
}

const LIGHT_ALIASES: Record<string, Render3Light> = {
  original: 'original', manter: 'original', igual: 'original',
  dia: 'dia', diurna: 'dia', day: 'dia', daylight: 'dia',
  entardecer: 'entardecer', pordosol: 'entardecer', sunset: 'entardecer', goldenhour: 'entardecer', fimdetarde: 'entardecer',
  noite: 'noite', noturna: 'noite', night: 'noite',
}

/** Luz do Renderizar 3.0. Sem valor = 'original' (a luz do print); inválida = null. */
export function resolveRender3Light(raw: unknown): Render3Light | null {
  if (raw === undefined || raw === null || raw === '') return 'original'
  if (typeof raw !== 'string') return null
  return LIGHT_ALIASES[norm(raw)] ?? null
}

/** Escala do Ampliar 3.0. Sem valor = 2×; fora de 2× ou 4× = null. */
export function resolveUpscale3Factor(raw: unknown): Upscale3Factor | null {
  if (raw === undefined || raw === null || raw === '') return 2
  const n = norm(String(raw))
  if (n === '2' || n === '2x') return 2
  if (n === '4' || n === '4x') return 4
  return null
}

export function render3Cost(engine: Render3EngineId): number {
  return render3Nodes(engine)
}

export function upscale3Cost(): number {
  return UPSCALE3_NODES
}

/**
 * O que o modelo vê em consultar_engines. Só nome, opções por clique e custo:
 * o seletor do 3.0 não descreve os motores, para não direcionar a escolha
 * (decisão do dono, 02/12/2026).
 */
export function render3Catalog() {
  return {
    motores: render3EngineOrder(quasar35FlagOn()).map(id => ({
      id,
      nome: RENDER3_ENGINES[id].name,
      opcoes_por_clique: RENDER3_ENGINES[id].variants.length,
      custo_nodes: render3Nodes(id),
    })),
    padrao: RENDER3_DEFAULT_ENGINE,
    luz: RENDER3_LIGHTS,
    resolucao: '2K (para mais, use o Ampliar depois)',
  }
}

export function upscale3Catalog() {
  return {
    escalas: ['2x', '4x'],
    custo_nodes: UPSCALE3_NODES,
    observacao: 'mesmo preço em 2x e 4x; entrega até 8K; planta e desenho técnico saem em PNG',
  }
}
