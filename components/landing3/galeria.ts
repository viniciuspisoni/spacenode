// Imagens da LP do 3.0, escolhidas pelo dono em 01/12/2026 entre os renders da sessão do
// vídeo de divulgação e os de outros usuários. Arquivos em public/lp3/galeria/<key>.webp
// (2048 px) e, quando há, o print do SketchUp que gerou o render em <key>-base.webp.
// O print de cada render foi achado na conta do escritório por correlação de gradiente.
//
// `pending: true` = autor sem autorização registrada em marketing/AUTORIZACOES.md.
// Essas imagens NÃO podem ir ao ar antes do aceite: tire-as daqui ou registre o aceite.

export const OFFICES = {
  muda: 'muda • arquitetura possível',
  enne: 'ENNE Arquitetura e Interiores',
  plentz: 'PLENTZstudio',
  miolla: 'Paula Miolla',
  laiser: 'Nathalia Laiser',
  costa: 'Nathalia Costa',
} as const

export type Office = keyof typeof OFFICES

export type Shot = {
  key: string
  scene: string
  office: Office
  w: number
  h: number
  pending?: boolean
}

const src = (key: string) => `/lp3/galeria/${key}.webp`
const base = (key: string) => `/lp3/galeria/${key}-base.webp`
export const shotSrc = src
export const shotBase = base
/** Miniaturas das faixas (480 e 960 px), para a galeria não baixar os arquivos de 2048 px. */
export const shotSrcSet = (key: string) => `/lp3/galeria/m/${key}-480.webp 480w, /lp3/galeria/m/${key}-960.webp 960w`

export const SHOTS: Shot[] = [
  { key: 'natalia-003', scene: 'Fachada residencial', office: 'enne', w: 2048, h: 960 },
  { key: 'muda-079', scene: 'Estar e jantar com sofá bordô', office: 'muda', w: 2048, h: 1082 },
  { key: 'bruna-020', scene: 'Lareira central', office: 'plentz', w: 2048, h: 1458 },
  { key: 'natalia-012', scene: 'Cozinha com jantar', office: 'enne', w: 2048, h: 945 },
  { key: 'muda-065', scene: 'Estante bordô', office: 'muda', w: 2048, h: 1152 },
  { key: 'bruna-007', scene: 'Estar com lareira', office: 'plentz', w: 2048, h: 1143 },
  { key: 'natalia-009', scene: 'Jantar integrado', office: 'enne', w: 2048, h: 945 },
  { key: 'muda-062', scene: 'Bar com pôster', office: 'muda', w: 2048, h: 1152 },
  { key: 'natalia-010', scene: 'Hall com escada e jardim', office: 'enne', w: 2048, h: 960 },
  { key: 'bruna-014', scene: 'Estar com sofá azul', office: 'plentz', w: 2048, h: 831 },
  { key: 'muda-002', scene: 'Sala integrada com home office', office: 'muda', w: 2048, h: 949 },
  { key: 'natalia-002', scene: 'Living com ripado', office: 'enne', w: 2048, h: 945 },
  { key: 'bruna-019', scene: 'Jantar com lareira de pedra', office: 'plentz', w: 2048, h: 1639 },
  { key: 'muda-033', scene: 'Escritório com teto bordô', office: 'muda', w: 2048, h: 1071 },
  { key: 'natalia-005', scene: 'Estar com lareira e estantes', office: 'enne', w: 2048, h: 945 },
  { key: 'muda-044', scene: 'Cozinha com ilha', office: 'muda', w: 2048, h: 1071 },
  { key: 'bruna-008', scene: 'Casa de campo integrada', office: 'plentz', w: 2048, h: 1130 },
  { key: 'natalia-011', scene: 'Cozinha gourmet com varanda', office: 'enne', w: 2048, h: 768 },
  { key: 'muda-080', scene: 'Canto alemão', office: 'muda', w: 2048, h: 991 },
  { key: 'natalia-001', scene: 'Estar com lareira a lenha', office: 'enne', w: 2048, h: 960 },
  { key: 'bruna-012', scene: 'Estar com violões', office: 'plentz', w: 2048, h: 1143 },
  { key: 'muda-045', scene: 'Sala com cimento queimado', office: 'muda', w: 2048, h: 1047 },
  { key: 'natalia-004', scene: 'Cozinha com cobogó', office: 'enne', w: 2048, h: 1040 },
  { key: 'muda-023', scene: 'Cozinha com bar', office: 'muda', w: 2048, h: 1227 },
  { key: 'bruna-021', scene: 'Estar com parede de pedra', office: 'plentz', w: 2048, h: 1552 },
  { key: 'natalia-007', scene: 'Estar com ripado', office: 'enne', w: 2048, h: 945 },
  { key: 'muda-029', scene: 'Cozinha com vista para a sala', office: 'muda', w: 2048, h: 1234 },
  { key: 'natalia-013', scene: 'Cozinha com ladrilhos', office: 'enne', w: 2048, h: 960 },
  { key: 'muda-051', scene: 'Jantar e cozinha', office: 'muda', w: 2048, h: 1071 },
  { key: 'bruna-029', scene: 'Quarto de bebê', office: 'plentz', w: 2048, h: 1130 },
  { key: 'natalia-015', scene: 'Suíte com marcenaria', office: 'enne', w: 2048, h: 945 },
  { key: 'muda-032', scene: 'Sala com bancada', office: 'muda', w: 2048, h: 1234 },
  { key: 'natalia-017', scene: 'Suíte com closet de vidro', office: 'enne', w: 2048, h: 1460 },
  { key: 'muda-052', scene: 'Cozinha em madeira clara', office: 'muda', w: 2048, h: 1059 },
  { key: 'natalia-020', scene: 'Fachada frontal', office: 'enne', w: 2000, h: 938 },
  { key: 'muda-026', scene: 'Cozinha em U', office: 'muda', w: 2048, h: 1234 },
  { key: 'muda-035', scene: 'Escritório de canto', office: 'muda', w: 2048, h: 1071 },
  { key: 'muda-034', scene: 'Escritório visto da porta', office: 'muda', w: 1734, h: 907 },
]

// Fora até o aceite (dono, 01/12/2026): Paula Miolla cdf5a515-63056726, cdf5a515-f2a4c18b,
// cdf5a515-233db993; Nathalia Laiser c6b2e833-b216762e; Nathalia Costa 8674c1b4-1b94a4e4,
// 8674c1b4-315bb078. Arquivos guardados fora do site (tests/bench3/data/galeria-pendentes).

// Antes e depois do meio da página: poucos pares, os mais fortes. O primeiro ocupa a largura toda.
// O par do sofá bordô (muda-079) saiu a pedido do dono em 01/12/2026; o render segue na galeria.
export const PAIRS = ['natalia-003', 'bruna-020', 'muda-065', 'natalia-009', 'bruna-007']
