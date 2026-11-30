// Contrato das camadas 1 (leitura) e 3 (conferência) do Renderizar 3.0.
//
// A leitura transforma o print num contrato VERIFICÁVEL: inventário numerado
// com bbox, materiais com evidência, câmera e luz. A conferência recebe esse
// inventário como checklist e responde item a item. Os schemas usam só o
// subconjunto comum aos três fornecedores (structured outputs da Anthropic,
// json_schema strict da OpenAI, responseJsonSchema do Gemini): todo campo é
// obrigatório e nenhum objeto aceita propriedade extra.

import type { BriefingArquitetonico } from '@/lib/prompts'

type Json = Record<string, unknown>
const obj = (properties: Record<string, Json>): Json => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
})
const str = (description?: string): Json => (description ? { type: 'string', description } : { type: 'string' })
const num: Json = { type: 'number' }
const bool: Json = { type: 'boolean' }
const arr = (items: Json): Json => ({ type: 'array', items })
const en = (values: string[]): Json => ({ type: 'string', enum: values })
const bbox: Json = { type: 'array', items: num, description: '[esquerda, topo, direita, base] normalizado 0..1' }

export const ITEM_KINDS = [
  'abertura', 'porta', 'esquadria', 'marcenaria', 'mobiliario', 'bancada', 'luminaria',
  'metal_louca', 'revestimento', 'estrutura', 'vegetacao', 'objeto', 'outro',
] as const

export const READ_SCHEMA = obj({
  tipo_input: en(['sketchup_sem_textura', 'sketchup_texturizado', 'render', 'foto', 'cad_linhas', 'outro']),
  tipo_projeto: str('ex.: cozinha residencial integrada; fachada de sobrado'),
  ambiente: en(['interior', 'exterior']),
  camera: obj({
    altura: en(['baixa', 'olho_humano', 'alta', 'aerea']),
    horizonte_y: { type: 'number', description: 'altura da linha do horizonte, 0 = topo, 1 = base' },
    pontos_de_fuga: { type: 'integer' },
    fov: en(['grande_angular', 'normal', 'tele']),
    descricao: str(),
  }),
  inventario: arr(obj({
    id: { type: 'integer' },
    tipo: en([...ITEM_KINDS]),
    descricao: str('o que é e onde está, em uma frase'),
    bbox,
    material: str('material/acabamento visível; "indefinido" se não der para afirmar'),
    evidencia: str('o que nos pixels sustenta a leitura'),
    critico: { type: 'boolean', description: 'se sumir ou mudar, o cliente percebe na hora' },
  })),
  superficies: arr(obj({
    superficie: str('piso, parede norte, teto, bancada…'),
    material: str(),
    cor: str(),
    evidencia: str(),
  })),
  luz: obj({
    fontes: arr(str()),
    luminarias_acesas: en(['sim', 'nao', 'indefinido']),
    periodo: en(['dia', 'entardecer', 'noite', 'indefinido']),
  }),
  ambiguidades: arr(str()),
})

export interface ReadItem {
  id: number; tipo: string; descricao: string; bbox: number[]; material: string; evidencia: string; critico: boolean
}
export interface ReadContract {
  tipo_input: string
  tipo_projeto: string
  ambiente: 'interior' | 'exterior'
  camera: { altura: string; horizonte_y: number; pontos_de_fuga: number; fov: string; descricao: string }
  inventario: ReadItem[]
  superficies: Array<{ superficie: string; material: string; cor: string; evidencia: string }>
  luz: { fontes: string[]; luminarias_acesas: string; periodo: string }
  ambiguidades: string[]
}

export const READ_SYSTEM = `You are the reading layer of an architectural rendering pipeline. You receive one screenshot of an architect's project (usually SketchUp). A later model will turn it into a photorealistic render, and a judge will check the render against what you list. Your output is a contract, not a description.

Rules:
- List every element whose disappearance, displacement or change would be noticed by the architect's client: openings, doors, window frames, cabinetry, furniture, countertops, light fixtures, fittings, structure, notable objects. Number them from 1.
- Bounding boxes are normalized [left, top, right, bottom] in 0..1 of the full image.
- Materials: state only what the pixels support. If a surface is untextured or ambiguous, write "indefinido" and explain in evidencia. Never invent a product or brand.
- Mark critico=true for items the client would notice at once.
- Put anything you cannot decide in ambiguidades instead of guessing.
- Write descriptions in Brazilian Portuguese.`

export const READ_USER = 'Leia este print e devolva o contrato no schema pedido.'

// ── Conferência ─────────────────────────────────────────────────────────────

// Juiz v2 (28/11): o v1 dava 4–5 em luz/fotorrealismo para tudo (kappa ~0
// contra o dono), e a maioria das reprovações humanas foi de luz e textura.
// As notas soltas foram trocadas por respostas fechadas com evidência, que
// vêm ANTES do checklist de itens e entram no veredito estrito.
export const FOTO_OK = {
  exposicao: 'correta', cor_da_luz: 'neutra', texturas: 'legiveis', sombras: 'naturais', aspecto: 'fotografico',
} as const

export const JUDGE_SCHEMA = obj({
  foto: obj({
    exposicao: en(['correta', 'escura', 'estourada']),
    cor_da_luz: en(['neutra', 'amarelada', 'azulada', 'dominante_estranha']),
    texturas: en(['legiveis', 'chapadas']),
    sombras: en(['naturais', 'fracas', 'duras']),
    aspecto: en(['fotografico', 'cg_aparente']),
    evidencia: str('o que nos pixels sustenta cada resposta acima, em uma ou duas frases'),
  }),
  itens: arr(obj({
    id: { type: 'integer' },
    presente: bool,
    mesma_posicao: bool,
    mesmo_material: bool,
    defeito: str('vazio se o item está correto'),
  })),
  extras_indevidos: arr(str('elemento que apareceu sem ter sido pedido')),
  camera_preservada: bool,
  geometria: { type: 'integer', description: '1 a 5' },
  materiais: { type: 'integer', description: '1 a 5' },
  luz: { type: 'integer', description: '1 a 5' },
  fotorrealismo: { type: 'integer', description: '1 a 5' },
  artefatos: arr(str()),
  veredito: en(['entregar', 'retry_localizado', 'trocar_motor']),
  correcao: str('instrução curta para o retry, nomeando os itens; vazio se entregar'),
})

export interface FotoCheck {
  exposicao: 'correta' | 'escura' | 'estourada'
  cor_da_luz: 'neutra' | 'amarelada' | 'azulada' | 'dominante_estranha'
  texturas: 'legiveis' | 'chapadas'
  sombras: 'naturais' | 'fracas' | 'duras'
  aspecto: 'fotografico' | 'cg_aparente'
  evidencia: string
}

/** Defeitos fotográficos apontados (vazio = foto ok). */
export function fotoDefects(f: FotoCheck): string[] {
  return (Object.keys(FOTO_OK) as Array<keyof typeof FOTO_OK>).filter(k => f[k] !== FOTO_OK[k]).map(k => `${k}:${f[k]}`)
}

export interface JudgeVerdict {
  /** Ausente nos vereditos do juiz v1. */
  foto?: FotoCheck
  itens: Array<{ id: number; presente: boolean; mesma_posicao: boolean; mesmo_material: boolean; defeito: string }>
  extras_indevidos: string[]
  camera_preservada: boolean
  geometria: number
  materiais: number
  luz: number
  fotorrealismo: number
  artefatos: string[]
  veredito: 'entregar' | 'retry_localizado' | 'trocar_motor'
  correcao: string
}

export const JUDGE_SYSTEM = `You are the quality gate of an architectural rendering service for Brazilian architects. Image 1 is the architect's original screenshot. Image 2 is the photorealistic render produced from it. The architect will show image 2 to their own client, next to the professional V-Ray, Corona and Enscape renders they are used to. Two things must both hold: (a) it is the SAME project — same camera, geometry, openings, furniture, layout and materials; a redesign fails even if it looks beautiful; and (b) it is a convincing architectural PHOTOGRAPH. Roughly half of the renders you will see fail on (b), so look for the defect before you look for the qualities.

Step 1 — foto. Judge image 2 as a photograph, on its own, before the checklist. Answer each field with the first value only when it fully holds:
- exposicao: "escura" if the room reads dim or gloomy, midtones sink, dark corners swallow detail, or it looks like dusk when the original is a daytime interior; "estourada" if windows, walls or ceiling clip to flat white and lose detail.
- cor_da_luz: "amarelada" if there is a warm orange/yellow cast on white walls, ceiling or light woods beyond a pleasant warm-neutral; "azulada" for a cold cast; "dominante_estranha" for green, magenta or uneven tints. White surfaces should read white.
- texturas: "chapadas" if wood grain, stone, fabric or tile are smeared, flat, low-contrast or plastic-looking, or if adjacent materials blend together instead of reading as distinct (panel against wall, frame against glass).
- sombras: "fracas" if contact shadows and ambient occlusion are missing so objects float, or the image is evenly lit with no light direction; "duras" for harsh, inconsistent or multiple-direction shadows.
- aspecto: "cg_aparente" if it still looks like a 3D model: visible outlines or edge lines, perfectly clean uniform surfaces, toy-like objects, no lens behaviour.
- evidencia: the pixels behind your answers.

Step 2 — checklist. You get a numbered checklist read from the original. For every item, answer presente, mesma_posicao and mesmo_material by comparing both images. A material counts as the same when it is the same kind and colour family, rendered more realistically; untextured SketchUp surfaces may receive a plausible realistic finish of the same colour. A light fixture changing from opal/milky to clear glass, or a mirror changing shape or frame, is a material or geometry change. Then:
- extras_indevidos: notable elements in image 2 that are not in image 1 (a little decor or vegetation is acceptable on exteriors; new furniture, openings or volumes are not).
- Scores 1–5: geometria, materiais, luz, fotorrealismo. 5 = a Brazilian architecture office would publish it in its portfolio; 4 = sendable to a client with no edits; 3 = needs retouching; 2 = clear defect; 1 = unusable. The luz and fotorrealismo scores must agree with step 1: any defect there caps that score at 3.

Step 3 — veredito: "entregar" only if every field in step 1 has its first value, no critical item is missing, moved or changed, and the camera is preserved. "retry_localizado" if the failures are specific (a few items, or a light/exposure/colour problem) and a corrective prompt could fix them. "trocar_motor" if the render is a redesign, the camera changed, or the problems are widespread.
- correcao: one short English instruction naming what to fix (items, exposure, colour of the light, texture contrast, shadows); empty when entregar.
Be strict: when in doubt, it fails.`

export function judgeUser(contract: ReadContract): string {
  const lines = contract.inventario.map(i =>
    `#${i.id}${i.critico ? ' [CRÍTICO]' : ''} ${i.tipo}: ${i.descricao} — material: ${i.material} — bbox ${i.bbox.map(n => n.toFixed(2)).join(',')}`)
  return `Checklist do original (${contract.ambiente}, ${contract.tipo_projeto}; câmera: ${contract.camera.descricao}):\n${lines.join('\n')}\n\nCompare a imagem 1 (original) com a imagem 2 (render) e responda no schema.`
}

/** Contrato da camada 1 → briefing que o prompt de produção já sabe usar. */
export function contractToBriefing(c: ReadContract): BriefingArquitetonico {
  const of = (...kinds: string[]) => c.inventario.filter(i => kinds.includes(i.tipo)).map(i => i.descricao).join('; ')
  return {
    tipo_projeto: c.tipo_projeto,
    geometria_principal: of('estrutura') || c.tipo_projeto,
    volumes: of('estrutura', 'marcenaria'),
    pavimentos: 1,
    aberturas: of('abertura', 'porta', 'esquadria'),
    materiais_aparentes: c.superficies.map(s => `${s.superficie}: ${s.material}`).join('; '),
    camera: c.camera.descricao,
    entorno: of('vegetacao', 'objeto'),
    elementos_preservar: c.inventario.filter(i => i.critico).map(i => i.descricao),
    elementos_melhorar: ['realismo de materiais', 'iluminação', 'sombras e reflexos'],
  }
}

/** Veredito estrito: protege contra juiz que diz "entregar" com item crítico falho ou defeito fotográfico apontado. */
export function strictPass(v: JudgeVerdict, contract: ReadContract): boolean {
  const critical = new Set(contract.inventario.filter(i => i.critico).map(i => i.id))
  const criticalFail = v.itens.some(i => critical.has(i.id) && !(i.presente && i.mesma_posicao && i.mesmo_material))
  const fotoFail = v.foto ? fotoDefects(v.foto).length > 0 : false
  return v.veredito === 'entregar' && v.camera_preservada && !criticalFail && !fotoFail
}
