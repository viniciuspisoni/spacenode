// scripts/bakeoff/adapters/vertex-model-override.ts
//
// Adaptador do Nano Banana 3 (Vertex) — SÓ do harness.
//
// A camada de fornecedor de produção (lib/ai/image-provider) ainda não tem o
// NB 3 no mapa de modelos. Em vez de duplicar a chamada ao Vertex (rótulos por
// imagem, mediaResolution, retry de capacidade, leitura da imagem final), este
// adaptador reusa a chamada de produção do Nano Banana 2.1 e troca SÓ o id do
// modelo, pela variável que o próprio mapa já lê (GCP_IMAGE_MODEL_NANO_BANANA_21).
// A troca vale durante a chamada e é desfeita em seguida; nada em lib/ muda.
//
// As chamadas ao Vertex rodam uma de cada vez (raia única em run.ts), então
// trocar a variável do processo não vaza para outra geração.

import type { GenerateImageArgs, GenerateImageResult } from '@/lib/ai/image-provider'

const MODEL_ENV = 'GCP_IMAGE_MODEL_NANO_BANANA_21'
export const NB21_FAL_ENDPOINT = 'google/nano-banana-2.1/edit'

let busy = false

export async function generateWithVertexModel(model: string, args: GenerateImageArgs): Promise<GenerateImageResult> {
  if (args.falEndpoint !== NB21_FAL_ENDPOINT) throw new Error('vertex-model-override: endpoint base inesperado')
  if (busy) throw new Error('vertex-model-override: chamada concorrente — as gerações do Vertex devem rodar em série')
  busy = true
  const previous = process.env[MODEL_ENV]
  process.env[MODEL_ENV] = model
  try {
    const { generateImage } = await import('@/lib/ai/image-provider')
    const result = await generateImage(args)
    // Sem credencial do Vertex a camada cai no fal em silêncio — aí o modelo
    // medido seria o 2.1 do fal, não o NB 3. Recusa em vez de gravar errado.
    if (result.provider !== 'gcp' || result.providerModel !== model) {
      throw new Error(`rota inesperada: ${result.provider}/${result.providerModel} (esperado gcp/${model})`)
    }
    return result
  } finally {
    if (previous === undefined) delete process.env[MODEL_ENV]
    else process.env[MODEL_ENV] = previous
    busy = false
  }
}
