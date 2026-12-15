// scripts/bakeoff/lib/env.ts
//
// Ambiente do bake-off. Carrega o .env.local (mesmo leitor dos outros scripts
// do repo) e trava a rota de cada fornecedor ANTES de qualquer import do
// pipeline — lib/ai/image-provider lê parte dessas variáveis no carregamento
// do módulo.
//
// Nada aqui imprime valor de chave: só o NOME e se está presente.

import fs from 'node:fs'
import path from 'node:path'

/** Pasta de saída (fora do git). BAKEOFF_OUTPUT_DIR só existe para os testes. */
export const OUTPUT_ROOT = path.resolve(process.env.BAKEOFF_OUTPUT_DIR?.trim() || path.join(process.cwd(), 'bakeoff-output'))

/** Travas do harness: valem por cima do .env.local, só dentro deste processo. */
const FORCED: Record<string, string> = {
  // Vertex direto, como o Vega de produção…
  IMAGE_PROVIDER_PRIMARY: 'gcp',
  // …mas SEM cair pro fal quando falha: no bake-off a falha é o dado
  // (critério 3 da spec) e o fallback trocaria o motor medido sem avisar.
  IMAGE_PROVIDER_FALLBACK: 'none',
  // Sem corrida paralela (hedge): paga duas gerações e mascara a latência.
  IMAGE_GCP_HEDGE_MS: '0',
  SEEDREAM_ARK_HEDGE_MS: '0',
  // Seedream 5.0 Pro e 5.5 pela ModelArk (rota da seção 2 da spec).
  SEEDREAM_ROUTE: 'ark',
}

let loaded = false

export function loadEnv(): void {
  if (loaded) return
  loaded = true
  const file = path.resolve(process.cwd(), '.env.local')
  if (!fs.existsSync(file)) {
    throw new Error('bake-off: .env.local não encontrado. Rode na raiz do projeto (a pasta que tem o .env.local).')
  }
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
  }
  for (const [k, v] of Object.entries(FORCED)) process.env[k] = v
}

const has = (name: string) => !!process.env[name]?.trim()

export type Route = 'vertex' | 'ark' | 'fal' | 'openai'

/** O que cada rota precisa do .env.local. Devolve os NOMES que faltam. */
export function missingKeys(route: Route): string[] {
  switch (route) {
    case 'vertex': {
      const missing: string[] = []
      if (!has('GOOGLE_VERTEX_PROJECT')) missing.push('GOOGLE_VERTEX_PROJECT')
      if (!has('GOOGLE_VERTEX_CREDENTIALS_JSON') && !has('GOOGLE_APPLICATION_CREDENTIALS')) {
        missing.push('GOOGLE_VERTEX_CREDENTIALS_JSON ou GOOGLE_APPLICATION_CREDENTIALS')
      }
      return missing
    }
    case 'ark':    return has('ARK_API_KEY') ? [] : ['ARK_API_KEY']
    case 'fal':    return has('FAL_KEY') ? [] : ['FAL_KEY']
    case 'openai': return has('OPENAI_API_KEY') ? [] : ['OPENAI_API_KEY']
  }
}

/** Banco (leitura) e auditoria semântica (Gemini de texto/visão). */
export function missingCoreKeys(opts: { audit: boolean }): string[] {
  const missing: string[] = []
  if (!has('NEXT_PUBLIC_SUPABASE_URL')) missing.push('NEXT_PUBLIC_SUPABASE_URL')
  if (!has('SUPABASE_SERVICE_ROLE_KEY')) missing.push('SUPABASE_SERVICE_ROLE_KEY')
  if (opts.audit) {
    const viaVertex = process.env.GEMINI_VIA_VERTEX === '1' && missingKeys('vertex').length === 0
    if (!viaVertex && !has('GEMINI_API_KEY')) missing.push('GEMINI_API_KEY (auditoria semântica)')
  }
  return missing
}

// ── Argumentos de linha de comando ───────────────────────────────────────────

export function arg(name: string): string | undefined {
  const hit = process.argv.find(a => a === `--${name}` || a.startsWith(`--${name}=`))
  if (!hit) return undefined
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : ''
}

export const flag = (name: string) => arg(name) !== undefined

export function list(name: string): string[] | undefined {
  const v = arg(name)
  return v ? v.split(',').map(s => s.trim()).filter(Boolean) : undefined
}

/** Pasta da rodada: bakeoff-output/<run>. */
export function runDir(run: string): string {
  if (!/^[a-z0-9][a-z0-9_-]{0,40}$/i.test(run)) throw new Error(`bake-off: nome de rodada inválido: ${run}`)
  return path.join(OUTPUT_ROOT, run)
}

export function writeJson(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(data, null, 2))
}

export function readJson<T>(file: string): T | null {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as T } catch { return null }
}
