// ── Renderizar, Ampliar e Animar 3.0 no Nodi: nomes, configurações e custo ───
//
// O modelo fala do jeito do usuário ("Rigel 3.0", "quasar 3.0", "4x",
// "entardecer", "Polaris", "vertical"); aqui isso vira o id e o valor que a
// rota do módulo aceita. Custo sempre das tabelas do próprio módulo
// (lib/render3/config, lib/upscale3/config, lib/animar3/engines): mudou o
// preço lá, muda a proposta do Nodi.
//
// Cuidado com o Quasar: "Quasar 3.0" é o motor 3.0 de id interno 'altair';
// "quasar" sozinho continua sendo o Quasar do Renderizar clássico.

import { RENDER3_DEFAULT_ENGINE, RENDER3_ENGINES, RENDER3_ENGINE_ORDER, render3Nodes, type Render3EngineId } from '@/lib/render3/config'
import { RENDER3_LIGHTS, type Render3Light } from '@/lib/render3/prompt'
import { UPSCALE3_NODES } from '@/lib/upscale3/config'
import type { Upscale3Factor } from '@/lib/upscale3/scale'
import {
  ANIMAR3_DEFAULT_ENGINE, ANIMAR3_ENGINES, ANIMAR3_ENGINE_ORDER, animar3Nodes, animar3Unsupported,
  type Animar3EngineId,
} from '@/lib/animar3/engines'
import { TAKES, isTakeId, type TakeId } from '@/lib/video/direction/takes'
import { DURATIONS, FORMATS, isDurationId, type DurationId, type FormatId } from '@/lib/video/direction/engines'

/** Minúsculas, sem acento, só letras e números ("Quasar 3.0" → "quasar30"). */
const norm = (v: string) => v.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '')

/** Motor do Renderizar 3.0 pelo id ou pelo nome. null = não é motor 3.0. */
export function resolveRender3Engine(raw: unknown): Render3EngineId | null {
  if (typeof raw !== 'string') return null
  const n = norm(raw)
  if (!n) return null
  for (const id of RENDER3_ENGINE_ORDER) {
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
    motores: RENDER3_ENGINE_ORDER.map(id => ({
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

// ── Animar 3.0 ────────────────────────────────────────────────────────────────
// O Nodi não gera o vídeo: a proposta abre o Animar 3.0 preenchido (imagem,
// motor, duração, movimento, formato) e o clique que gasta nodes é o da tela.

/** Motor do Animar 3.0 pelo id ou pelo nome ("Polaris 3.0", "capella"). */
export function resolveAnimar3Engine(raw: unknown): Animar3EngineId | null {
  if (typeof raw !== 'string') return null
  const n = norm(raw)
  if (!n) return null
  for (const id of ANIMAR3_ENGINE_ORDER) {
    if (n === id || n === `${id}30` || n === `${id}3` || n === norm(ANIMAR3_ENGINES[id].name)) return id
  }
  return null
}

/** Duração em segundos. Sem valor = 5 s; fora de 5 ou 10 s = null. */
export function resolveAnimar3Duration(raw: unknown): DurationId | null {
  if (raw === undefined || raw === null || raw === '') return '5'
  const n = norm(String(raw)).replace(/(segundos|seg|s)$/, '')
  return isDurationId(n) ? n : null
}

const TAKE_ALIASES: Record<string, TakeId> = {
  ...Object.fromEntries(Object.values(TAKES).map(t => [norm(t.label), t.id])),
  zoomin: 'aproximar', dollyin: 'aproximar', avancar: 'aproximar', aproximacao: 'aproximar',
  zoomout: 'afastar', dollyout: 'afastar', recuar: 'afastar',
  lateral: 'deslizar', travelling: 'deslizar', truck: 'deslizar',
  orbitar: 'revelar', orbita: 'revelar', arco: 'revelar',
  closeup: 'detalhe',
  parada: 'fixa', estatica: 'fixa', camerafixa: 'fixa',
}

/** Movimento pelo id ou pelo nome da tela ("Câmera fixa"). null = não existe. */
export function resolveAnimar3Take(raw: unknown): TakeId | null {
  if (typeof raw !== 'string') return null
  const n = norm(raw)
  if (isTakeId(n)) return n
  return TAKE_ALIASES[n] ?? null
}

const FORMAT_ALIASES: Record<string, FormatId> = {
  '169': '16:9', horizontal: '16:9', paisagem: '16:9', apresentacao: '16:9',
  '916': '9:16', vertical: '9:16', reels: '9:16', stories: '9:16', retrato: '9:16',
  original: 'original', daimagem: 'original', proporcaodaimagem: 'original',
}

/** Formato do vídeo. null = não existe. */
export function resolveAnimar3Format(raw: unknown): FormatId | null {
  if (typeof raw !== 'string') return null
  return FORMAT_ALIASES[norm(raw)] ?? null
}

export interface Animar3Settings {
  engine: Animar3EngineId
  duration: DurationId
  /** null = a tela sugere pela leitura da imagem. */
  take: TakeId | null
  /** null = a tela escolhe pela imagem (vertical vira 9:16). */
  format: FormatId | null
  /** Motivo, quando o motor pedido não faz o movimento e a proposta trocou. */
  switched: string | null
}

const pick = (s: Record<string, string>, ...keys: string[]) => keys.map(k => s[k]).find(v => v !== undefined && v !== '')

/**
 * Configuração do Animar 3.0 a partir das settings do modelo. Motor e duração
 * têm padrão (o da tela); movimento e formato, quando vierem, precisam existir.
 * Pedido que o motor não faz troca para o outro, como a tela faz.
 */
export function resolveAnimar3Settings(
  settings: Record<string, string>,
): { ok: true; value: Animar3Settings } | { ok: false; error: string } {
  const rawEngine = pick(settings, 'motor', 'engine', 'model')
  let engine = rawEngine === undefined ? ANIMAR3_DEFAULT_ENGINE : resolveAnimar3Engine(rawEngine)
  if (!engine) return { ok: false, error: `motor inválido — o Animar 3.0 tem ${ANIMAR3_ENGINE_ORDER.join('|')}` }
  const duration = resolveAnimar3Duration(pick(settings, 'duracao', 'duration'))
  if (!duration) return { ok: false, error: `duração inválida — use ${DURATIONS.join(' ou ')} segundos` }
  const rawTake = pick(settings, 'movimento', 'take')
  const take = rawTake === undefined ? null : resolveAnimar3Take(rawTake)
  if (rawTake !== undefined && !take) return { ok: false, error: `movimento inválido — use ${Object.keys(TAKES).join('|')}` }
  const rawFormat = pick(settings, 'formato', 'format')
  const format = rawFormat === undefined ? null : resolveAnimar3Format(rawFormat)
  if (rawFormat !== undefined && !format) return { ok: false, error: `formato inválido — use ${FORMATS.join('|')}` }

  let switched: string | null = null
  if (take) {
    const why = animar3Unsupported(engine, { take, withEnd: false })
    const other = why ? ANIMAR3_ENGINE_ORDER.find(id => !animar3Unsupported(id, { take, withEnd: false })) : undefined
    if (why && other) { switched = why; engine = other }
  }
  return { ok: true, value: { engine, duration, take, format, switched } }
}

export function animar3Cost(engine: Animar3EngineId, duration: DurationId): number {
  return animar3Nodes(engine, duration)
}

/**
 * O que o modelo vê em consultar_engines: nome, resolução, espera, custo e o
 * que cada motor faz (as diferenças são de função, não de gosto).
 */
export function animar3Catalog() {
  return {
    motores: ANIMAR3_ENGINE_ORDER.map(id => {
      const e = ANIMAR3_ENGINES[id]
      return {
        id,
        nome: e.name,
        resolucao: e.resolution,
        espera: { '5': e.wait['5'], '10': e.wait['10'] },
        custo_nodes: { '5': animar3Nodes(id, '5'), '10': animar3Nodes(id, '10') },
        movimentos: [...e.takes],
        termina_em_outra_imagem: e.supportsEnd,
      }
    }),
    padrao: ANIMAR3_DEFAULT_ENGINE,
    nomes_dos_movimentos: Object.fromEntries(Object.values(TAKES).map(t => [t.id, t.label])),
    duracoes_s: DURATIONS,
    formatos: FORMATS,
    observacao:
      'Confirmar abre o Animar preenchido; o usuário clica em Gerar vídeo. Sem movimento, a tela sugere pela leitura da imagem. ' +
      `"Termina em outra imagem" (dia → noite, print → render) se escolhe na tela, com a imagem final do usuário; só ${
        ANIMAR3_ENGINE_ORDER.filter(id => ANIMAR3_ENGINES[id].supportsEnd).map(id => ANIMAR3_ENGINES[id].name).join(' e ')
      } faz.`,
  }
}
