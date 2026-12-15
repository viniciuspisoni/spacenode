// scripts/bakeoff/lib/cases.ts
//
// Carrega um caso do bake-off a partir do banco de produção (SÓ LEITURA) e
// guarda o material em disco: bakeoff-output/cases/<id>/. As imagens são de
// clientes — a pasta inteira está no .gitignore.
//
// Três tipos de caso (cases.json):
//   render — tabela `renders`, Renderizar clássico. O prompt é RECONSTRUÍDO
//            pelo construtor de produção a partir do config_snapshot, com o
//            perfil de cada motor.
//   vista  — tabela `vistas`, Spaces (eixo Ângulo).
//   planta — tabela `renders`, Planta Humanizada.
// `vista` e `planta` têm pipelines próprios em produção; aqui eles REPETEM o
// prompt gravado no banco (o que o Vega recebeu), igual para todos os motores.

import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { OUTPUT_ROOT, readJson, writeJson } from './env'
import { readOnlyDb } from './db'

export interface CaseDef {
  id: string
  table: 'renders' | 'vistas'
  block: string
  kind: 'render' | 'vista' | 'planta'
  label: string
}

export interface CasesFile {
  version: number
  blocks: Record<string, string>
  smoke: { cases: string[]; engines: string[]; seeds: number }
  cases: CaseDef[]
}

export interface CaseImage {
  role: 'input' | 'material' | 'identity'
  url: string
  /** Campo de material (fachada, piso…) quando role = 'material'. */
  field?: string
  file: string
  mime: string
}

export interface CaseSnapshot extends CaseDef {
  projectType: 'interior' | 'exterior'
  images: CaseImage[]
  /** config_snapshot do render original (casos `render`). */
  config: Record<string, unknown> | null
  userPrompt: string | null
  /** Prompt gravado no banco — usado como está nos casos `vista` e `planta`. */
  storedPrompt: string | null
  preservationLevel: string | null
  /** O que mudou em relação à geração original, para o relatório. */
  deviations: string[]
  original: {
    engine: string | null
    createdAt: string | null
    outputUrl: string | null
    geometryScore: number | null
    semanticScore: number | null
    materials: number | null
  }
}

export function loadCasesFile(): CasesFile {
  const file = path.resolve(process.cwd(), 'scripts/bakeoff/cases.json')
  return JSON.parse(fs.readFileSync(file, 'utf8')) as CasesFile
}

export function caseDir(id: string): string {
  return path.join(OUTPUT_ROOT, 'cases', id)
}

const MATERIAL_FIELDS = new Set(['fachada', 'piso', 'esquadrias', 'paredes', 'teto', 'marcenaria', 'bancadas', 'elementos', 'outros'])

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null)

async function download(url: string, dir: string, stem: string): Promise<{ file: string; mime: string }> {
  if (!/^https:\/\//.test(url)) throw new Error(`imagem sem URL direta (${url.slice(0, 24)}…)`)
  // Mesmo leitor da produção: allowlist de hosts e bucket privado via service_role (GET).
  const { fetchStorageBuffer } = await import('@/lib/storage/fetch')
  const buffer = await fetchStorageBuffer(url)
  const meta = await sharp(buffer).metadata()
  const ext = meta.format === 'jpeg' ? 'jpg' : meta.format === 'png' ? 'png' : meta.format === 'webp' ? 'webp' : null
  if (!ext || !meta.width || !meta.height) throw new Error(`imagem ilegível (${stem})`)
  const file = path.join(dir, `${stem}.${ext}`)
  fs.writeFileSync(file, buffer)
  return { file, mime: `image/${meta.format}` }
}

export async function loadCase(def: CaseDef, opts: { refresh?: boolean } = {}): Promise<CaseSnapshot> {
  const dir = caseDir(def.id)
  const cached = readJson<CaseSnapshot>(path.join(dir, 'case.json'))
  if (cached && !opts.refresh && cached.images.every(i => fs.existsSync(i.file))) return cached
  fs.mkdirSync(dir, { recursive: true })

  const db = readOnlyDb()
  const deviations: string[] = []
  const wanted: { role: CaseImage['role']; url: string; field?: string; stem: string }[] = []
  let snapshot: Omit<CaseSnapshot, 'images'>

  if (def.table === 'renders') {
    const { data: row, error } = await db.from('renders')
      .select('id, created_at, input_url, output_url, prompt, user_prompt, engine, style, config_snapshot, generation_log')
      .eq('id', def.id).maybeSingle()
    if (error) throw new Error(`leitura de renders falhou: ${error.message}`)
    if (!row) throw new Error('render não encontrado')
    const config = obj(row.config_snapshot)
    const log = obj(row.generation_log)
    const fidelity = obj(log.fidelity)
    const audit = obj(fidelity.semantic_audit)

    const inputUrl = str(row.input_url)
    if (!inputUrl) throw new Error('render sem input_url')
    wanted.push({ role: 'input', url: inputUrl, stem: 'input' })

    if (def.kind === 'render') {
      const seen = new Set<string>()
      for (const raw of Array.isArray(config.material_refs) ? config.material_refs : []) {
        const field = str(obj(raw).field), url = str(obj(raw).url)
        if (!field || !url || !MATERIAL_FIELDS.has(field) || seen.has(field) || seen.size >= 4) continue
        seen.add(field)
        wanted.push({ role: 'material', url, field, stem: `ref-${seen.size}-${field}` })
      }
      if (log.anchor_used === true) deviations.push('sem âncora: o render original usou um render anterior como âncora de materiais, e a URL dela não fica gravada')
      if (log.structural_boost === true) deviations.push('sem "corrigir drift": a rodada mede a primeira tentativa crua')
      if (config.edge_map_native === true) deviations.push('mapa de bordas derivado do pixel: o mapa nativo do plugin não fica gravado')
    }

    const projectType = (def.kind === 'planta'
      ? 'interior'
      : str(config.projectType) ?? str(row.style)) === 'exterior' ? 'exterior' : 'interior'
    snapshot = {
      ...def, projectType,
      config: def.kind === 'render' ? config : null,
      userPrompt: str(row.user_prompt),
      storedPrompt: str(row.prompt),
      preservationLevel: null,
      deviations,
      original: {
        engine: str(row.engine), createdAt: str(row.created_at), outputUrl: str(row.output_url),
        geometryScore: num(fidelity.final_score) ?? num(obj(config.fidelity).final_score),
        semanticScore: num(audit.score),
        materials: num(obj(audit.attributes).materiais),
      },
    }
    if (def.kind === 'planta') deviations.push('prompt gravado do Vega, igual para todos os motores (a Planta tem pipeline próprio)')
  } else {
    const { data: row, error } = await db.from('vistas')
      .select('id, created_at, image_url, source_image_url, identity_image_url, prompt, engine, preservation_level, preservation_check, generation_log')
      .eq('id', def.id).maybeSingle()
    if (error) throw new Error(`leitura de vistas falhou: ${error.message}`)
    if (!row) throw new Error('vista não encontrada')
    const sourceUrl = str(row.source_image_url)
    if (!sourceUrl) throw new Error('vista sem source_image_url')
    // Ordem de produção (lib/spaces/generation): #1 geometria, #2 identidade.
    wanted.push({ role: 'input', url: sourceUrl, stem: 'input' })
    const identityUrl = str(row.identity_image_url)
    if (identityUrl && identityUrl !== sourceUrl) wanted.push({ role: 'identity', url: identityUrl, stem: 'identity' })
    deviations.push('prompt gravado do Vega, igual para todos os motores (o Spaces tem pipeline próprio); sem kit de materiais do Space')
    const check = obj(row.preservation_check)
    snapshot = {
      ...def, projectType: 'exterior',
      config: null, userPrompt: null, storedPrompt: str(row.prompt),
      preservationLevel: str(row.preservation_level),
      deviations,
      original: {
        engine: str(row.engine), createdAt: str(row.created_at), outputUrl: str(row.image_url),
        geometryScore: num(obj(obj(row.generation_log).fidelity).final_score),
        semanticScore: num(check.score),
        materials: num(obj(check.attributes).materiais),
      },
    }
  }

  const images: CaseImage[] = []
  for (const w of wanted) {
    try {
      const saved = await download(w.url, dir, w.stem)
      images.push({ role: w.role, url: w.url, field: w.field, ...saved })
    } catch (err) {
      // Sem o print não há caso. Amostra de material que sumiu vira desvio registrado.
      if (w.role === 'input') throw new Error(`print de entrada indisponível: ${(err as Error).message}`)
      deviations.push(`${w.role === 'material' ? `amostra de ${w.field}` : 'imagem de identidade'} indisponível, caso roda sem ela`)
    }
  }

  const full: CaseSnapshot = { ...snapshot, images }
  writeJson(path.join(dir, 'case.json'), full)
  return full
}
