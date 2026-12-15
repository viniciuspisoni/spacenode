// scripts/bakeoff/adapters/openai-images.ts
//
// Adaptador do GPT Image 2.6 Sunburst (OpenAI direto) — SÓ do harness.
//
// Mesmo contrato da rota direta do Orion (lib/orion/provider.ts, que hoje
// atende o 2.5): POST /v1/images/edits em multipart, os bytes das referências
// no corpo e na ordem, dimensão explícita derivada do print, qualidade `high`.
// O Orion de produção tem o modelo fixo no catálogo (2.5); para não tocar
// nele, a chamada do 2.6 mora aqui.
//
// Modelo conferido na doc oficial em 15/12/2026
// (developers.openai.com/api/docs/models/gpt-image-2.6-sunburst): id
// `gpt-image-2.6-sunburst`, /v1/images/edits suportado, mesma tarifa por
// token do 2.5 — por isso o custo usa a tabela de lib/orion/pricing.

import { orionSizeParam, orionTargetSize } from '@/lib/orion/config'
import { estimateOrionCostUsd, parseOpenAiUsage } from '@/lib/orion/pricing'

export interface OpenAiImagesArgs {
  model: string
  prompt: string
  images: { buffer: Buffer; mime: string }[]
  /** Dimensões do print (já orientado). */
  source: { width: number; height: number }
  timeoutMs: number
}

export interface OpenAiImagesResult {
  buffer: Buffer
  requestId: string | null
  requestedSize: string
  usd: number | null
  usage: unknown
}

export class OpenAiImagesError extends Error {
  constructor(message: string, readonly status: number | null, readonly code: string | null) {
    super(message)
    this.name = 'OpenAiImagesError'
  }
}

export async function generateOpenAiImage(args: OpenAiImagesArgs): Promise<OpenAiImagesResult> {
  const key = process.env.OPENAI_API_KEY?.trim()
  if (!key) throw new OpenAiImagesError('OPENAI_API_KEY ausente', null, 'missing_key')
  if (args.images.length === 0) throw new OpenAiImagesError('nenhuma imagem de referência', null, 'no_images')

  const size = orionTargetSize(args.source.width, args.source.height, '2k')
  const form = new FormData()
  form.append('model', args.model)
  form.append('prompt', args.prompt)
  form.append('size', orionSizeParam(size))
  form.append('quality', 'high')
  form.append('n', '1')
  form.append('output_format', 'png')
  args.images.forEach((img, i) => {
    const ext = (img.mime.split('/')[1] ?? 'png').replace('jpeg', 'jpg')
    // `image[]` repetido preserva a ordem — o prompt fala em "Image #1", "#2"…
    form.append('image[]', new Blob([new Uint8Array(img.buffer)], { type: img.mime }), `ref-${i + 1}.${ext}`)
  })

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), args.timeoutMs)
  try {
    const res = await fetch('https://api.openai.com/v1/images/edits', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        ...(process.env.OPENAI_ORG_ID?.trim() ? { 'OpenAI-Organization': process.env.OPENAI_ORG_ID.trim() } : {}),
        ...(process.env.OPENAI_PROJECT_ID?.trim() ? { 'OpenAI-Project': process.env.OPENAI_PROJECT_ID.trim() } : {}),
      },
      body: form,
      signal: ctrl.signal,
    })
    const requestId = res.headers.get('x-request-id')
    const json = await res.json().catch(() => null) as {
      data?: { b64_json?: string }[]; usage?: unknown; error?: { message?: string; type?: string; code?: string }
    } | null
    if (!res.ok || json?.error) {
      const code = json?.error?.code ?? json?.error?.type ?? null
      // Status + código + mensagem do fornecedor. Nunca o prompt, as imagens ou a chave.
      throw new OpenAiImagesError(`openai HTTP ${res.status} ${code ?? ''} ${(json?.error?.message ?? '').slice(0, 200)}`.trim(), res.status, code)
    }
    const b64 = json?.data?.[0]?.b64_json
    if (!b64) throw new OpenAiImagesError('openai não devolveu imagem', res.status, 'no_output')
    return {
      buffer: Buffer.from(b64, 'base64'),
      requestId,
      requestedSize: orionSizeParam(size),
      usd: estimateOrionCostUsd(parseOpenAiUsage(json?.usage)).usd,
      usage: json?.usage ?? null,
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw new OpenAiImagesError(`openai excedeu ${args.timeoutMs} ms`, null, 'timeout')
    throw err
  } finally {
    clearTimeout(timer)
  }
}
