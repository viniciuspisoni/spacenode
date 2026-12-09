// lib/edit-v4/mask-limits.ts
//
// Limites da seleção do Editar, num módulo SEM sharp: o navegador e o servidor
// precisam do MESMO número. Antes deste arquivo o teto vivia só no pipeline do
// servidor, e o editor mandava sem conferir uma máscara que ia ser recusada.
//
// Isso aconteceu em produção (out/2026): 6 de 8 falhas do "Inserir" foram
// máscaras 100% brancas, o "Selecionar tudo", e 3 falhas de "Trocar material"
// foram máscaras 100% pretas, traços pintados com o Fluxo baixo do painel
// Máscaras. A pessoa repetia o pedido 2 ou 3 vezes com a mesma mensagem.

/** Acima disto a "seleção" é a imagem inteira: não delimita nada. */
export const MAX_MASK_COVERAGE = 0.985

export type SelectionVerdict = 'empty' | 'whole' | 'partial'

/** O que uma cobertura (0–1) significa para o pedido. */
export function selectionVerdict(coverage: number): SelectionVerdict {
  if (!Number.isFinite(coverage) || coverage <= 0) return 'empty'
  if (coverage > MAX_MASK_COVERAGE) return 'whole'
  return 'partial'
}

/** Fração de pixels marcados numa máscara RGBA branco-sobre-preto. Quem manda é
 *  o canal R acima de 127, a mesma regra do servidor (`maskWhiteRatio`). */
export function rgbaMaskCoverage(data: ArrayLike<number>): number {
  const n = Math.floor(data.length / 4)
  if (n === 0) return 0
  let white = 0
  for (let i = 0; i < n; i++) if (data[i * 4] > 127) white++
  return white / n
}
