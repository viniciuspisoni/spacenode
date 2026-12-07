// Editar 3.0 — quais URLs as rotas aceitam. SERVER-ONLY.
//
// As rotas só confiam em imagens do bucket do SpaceNode, deste usuário, nas
// áreas do Editar 3.0 (ou na área de amostras do Renderizar 3.0, que o upload
// direto já usa). Assim ninguém manda uma URL qualquer para o motor pago.

import { assertSafeFetchUrl } from '@/lib/storage/fetch'

const BUCKET_PATH = '/space-mestres/'

export function ownedUrl(url: unknown, userId: string, dirs: readonly string[]): url is string {
  if (typeof url !== 'string') return false
  try { assertSafeFetchUrl(url) } catch { return false }
  return dirs.some(dir => url.includes(`${BUCKET_PATH}${userId}/${dir}/`))
}
