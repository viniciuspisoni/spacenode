// Qual imagem da resposta de um modelo de imagem do Gemini é o resultado.
//
// Os modelos de imagem do Gemini 3 que raciocinam antes de gerar podem
// devolver, na MESMA resposta, rascunhos do raciocínio (partes com
// `thought: true`, em resolução menor) antes da imagem final. Medido em
// 09/12/2026 no Vertex com o gemini-nano-banana-2.1 em 2K: parte 2 = rascunho
// 922×1152 (thought), parte 4 = final 1844×2304. Pegar a primeira imagem
// entregava o rascunho: o Quasar 3.0 saía em ~1 MP desde 03/12.
//
// Regra: a última imagem que não é pensamento. Se todas vierem marcadas como
// pensamento, a última delas (a documentação do Gemini diz que a última imagem
// do raciocínio é a renderizada) — falhar aqui mandaria a geração para o
// fallback pago sem necessidade.

interface InlineImagePart {
  thought?: boolean
  inlineData?: { data?: string; mimeType?: string }
}

export function finalImagePart<P extends InlineImagePart>(parts: readonly P[] | null | undefined): P | undefined {
  const images = (parts ?? []).filter(p => Boolean(p.inlineData?.data))
  for (let i = images.length - 1; i >= 0; i--) {
    if (images[i].thought !== true) return images[i]
  }
  return images[images.length - 1]
}
