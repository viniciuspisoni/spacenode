// Ficha de feedback do grupo beta: as perguntas.
//
// Fonte única da ficha: a página /app/feedback desenha a partir daqui, a rota
// valida contra isto (parse.ts) e o painel /admin/beta resume com estes rótulos.
// Mudou uma pergunta de forma que a resposta antiga deixe de comparar com a nova?
// Suba BETA_FEEDBACK_VERSION: cada resposta guarda a versão da ficha que viu.
//
// Foco pedido pelo dono (08/12/2026): problemas de usabilidade e o que falta na
// plataforma para o arquiteto produzir mais. Duas medidas se repetem a cada rodada
// para medir a evolução: UMUX-Lite (2 itens de 1 a 7, equivale ao SUS) e NPS.

export const BETA_FEEDBACK_VERSION = 1

export type Option = { id: string; label: string }

type Base = {
  id: string
  label: string
  hint?: string
  required?: boolean
}

export type SingleQuestion = Base & { kind: 'single'; options: Option[] }
export type MultiQuestion = Base & {
  kind: 'multi'
  options: Option[]
  /** Limite de marcações (ex.: "até três"). */
  max?: number
  /** Opção que exclui as outras ("Não travei em nada"). */
  exclusive?: string
}
export type ScaleQuestion = Base & {
  kind: 'scale'
  min: number
  max: number
  minLabel: string
  maxLabel: string
}
export type TextQuestion = Base & {
  kind: 'text'
  placeholder?: string
  maxLength: number
  rows?: number
}
/** Notas por ferramenta: uma linha para cada ferramenta marcada em `from`. */
export type GridQuestion = Base & {
  kind: 'grid'
  from: string
  dims: { id: string; label: string; hint: string }[]
  min: number
  max: number
}

export type Question = SingleQuestion | MultiQuestion | ScaleQuestion | TextQuestion | GridQuestion

export type Section = {
  id: string
  title: string
  lead: string
  questions: Question[]
}

/** Opção que abre um campo de texto curto ("Outra", "Outra coisa"). */
export const OTHER = 'outro'
export const OTHER_MAX = 200
export const otherKey = (questionId: string) => `${questionId}__${OTHER}`

const AGREE = { min: 1, max: 7, minLabel: 'Discordo totalmente', maxLabel: 'Concordo totalmente' }

export const BETA_FEEDBACK_SECTIONS: Section[] = [
  {
    id: 'trabalho',
    title: 'Seu trabalho.',
    lead: 'Para a gente entender de onde vem cada resposta.',
    questions: [
      {
        id: 'atuacao', kind: 'single', required: true,
        label: 'Qual é a sua atuação principal?',
        options: [
          { id: 'residencial', label: 'Arquitetura residencial' },
          { id: 'interiores', label: 'Design de interiores' },
          { id: 'comercial', label: 'Arquitetura comercial ou corporativa' },
          { id: 'incorporacao', label: 'Incorporação e mercado imobiliário' },
          { id: 'paisagismo', label: 'Paisagismo' },
          { id: 'estudante', label: 'Estudante' },
          { id: OTHER, label: 'Outra' },
        ],
      },
      {
        id: 'equipe', kind: 'single',
        label: 'Quantas pessoas trabalham no seu escritório?',
        options: [
          { id: '1', label: 'Só eu' },
          { id: '2-5', label: '2 a 5' },
          { id: '6-15', label: '6 a 15' },
          { id: '16+', label: 'Mais de 15' },
        ],
      },
      {
        id: 'frequencia', kind: 'single', required: true,
        label: 'Com que frequência você usou a SpaceNode nas últimas semanas?',
        options: [
          { id: 'diaria', label: 'Todo dia' },
          { id: 'semanal-varias', label: 'Algumas vezes por semana' },
          { id: 'semanal', label: 'Uma vez por semana' },
          { id: 'menos', label: 'Menos que isso' },
        ],
      },
      {
        id: 'origem', kind: 'multi',
        label: 'De onde vêm as imagens que você envia?',
        hint: 'Marque todas que usa.',
        options: [
          { id: 'sketchup', label: 'SketchUp' },
          { id: 'revit', label: 'Revit' },
          { id: 'archicad', label: 'Archicad' },
          { id: 'blender', label: 'Blender' },
          { id: 'rhino', label: 'Rhino' },
          { id: 'render', label: 'Render de outro programa (V-Ray, Enscape, Lumion, D5)' },
          { id: 'foto', label: 'Foto da obra ou do ambiente' },
          { id: 'croqui', label: 'Croqui ou desenho à mão' },
          { id: OTHER, label: 'Outro' },
        ],
      },
      {
        id: 'etapa', kind: 'multi',
        label: 'Em que momento do projeto você mais usa?',
        options: [
          { id: 'estudo', label: 'Estudo e conceito' },
          { id: 'apresentacao', label: 'Apresentação ao cliente' },
          { id: 'venda', label: 'Venda e lançamento imobiliário' },
          { id: 'portfolio', label: 'Portfólio e redes sociais' },
          { id: 'obra', label: 'Acompanhamento de obra' },
        ],
      },
    ],
  },
  {
    id: 'ferramentas',
    title: 'As ferramentas.',
    lead: 'Uma nota para o resultado e outra para o caminho até ele.',
    questions: [
      {
        id: 'ferramentas', kind: 'multi', required: true,
        label: 'Quais ferramentas você usou no beta?',
        options: [
          { id: 'renderizar', label: 'Renderizar' },
          { id: 'editar', label: 'Editar' },
          { id: 'ampliar', label: 'Ampliar' },
          { id: 'animar', label: 'Animar' },
          { id: 'planta', label: 'Planta humanizada' },
          { id: 'blocos', label: 'Blocos 3D' },
          { id: 'historico', label: 'Histórico' },
          { id: 'nodi', label: 'Nodi, o assistente' },
          { id: 'sketchup', label: 'Plugin do SketchUp' },
          { id: 'equipe', label: 'Equipe' },
        ],
      },
      {
        id: 'notas', kind: 'grid', from: 'ferramentas', min: 1, max: 5,
        label: 'Dê uma nota de 1 a 5 para cada uma.',
        hint: 'Pule a que não usou o bastante para avaliar.',
        dims: [
          { id: 'resultado', label: 'Resultado', hint: 'A imagem serviu para o trabalho?' },
          { id: 'facilidade', label: 'Facilidade', hint: 'Chegar lá foi simples?' },
        ],
      },
      {
        id: 'perda_tempo', kind: 'text', maxLength: 1500, rows: 3,
        label: 'Em qual ferramenta você mais perdeu tempo? Em que passo?',
        placeholder: 'Ex.: no Editar, para marcar só o piso sem pegar o rodapé.',
      },
    ],
  },
  {
    id: 'uso',
    title: 'O dia a dia.',
    lead: 'Onde a plataforma quebra o seu ritmo de trabalho.',
    questions: [
      {
        id: 'umux_atende', kind: 'scale', required: true, ...AGREE,
        label: 'Os recursos da SpaceNode atendem ao que eu preciso.',
      },
      {
        id: 'umux_facil', kind: 'scale', required: true, ...AGREE,
        label: 'A SpaceNode é fácil de usar.',
      },
      {
        id: 'travas', kind: 'multi', exclusive: 'nenhuma',
        label: 'Onde você travou ou se perdeu?',
        hint: 'Marque tudo que aconteceu pelo menos uma vez.',
        options: [
          { id: 'motor', label: 'Escolher o motor ou a configuração certa' },
          { id: 'custo', label: 'Saber quanto cada ação custa antes de gerar' },
          { id: 'espera', label: 'Esperar a geração terminar' },
          { id: 'prompt', label: 'Escrever o pedido em texto' },
          { id: 'geometria', label: 'O resultado mudou a geometria ou as proporções' },
          { id: 'materiais', label: 'Materiais, cores ou luz diferentes do que pedi' },
          { id: 'mascara', label: 'Marcar a área certa no Editar' },
          { id: 'passar', label: 'Levar uma imagem de uma ferramenta para outra' },
          { id: 'historico', label: 'Achar uma imagem antiga no Histórico' },
          { id: 'baixar', label: 'Baixar no tamanho ou no formato que preciso' },
          { id: 'erro', label: 'Erro ou geração que falhou sem explicação' },
          { id: 'celular', label: 'Usar no celular ou no tablet' },
          { id: 'plano', label: 'Entender plano, saldo e validade dos nodes' },
          { id: 'nenhuma', label: 'Não travei em nada' },
        ],
      },
      {
        id: 'incidente', kind: 'text', maxLength: 2000, rows: 4,
        label: 'Conte a última vez que algo te atrapalhou.',
        hint: 'O que você tentava fazer, o que aconteceu e o que esperava que acontecesse.',
      },
      {
        id: 'tentativas', kind: 'single',
        label: 'Quantas gerações, em média, até uma imagem que você mostraria ao cliente?',
        options: [
          { id: '1', label: 'Uma' },
          { id: '2-3', label: '2 ou 3' },
          { id: '4-6', label: '4 a 6' },
          { id: '7+', label: 'Mais de 6' },
          { id: 'nunca', label: 'Ainda não cheguei' },
        ],
      },
      {
        id: 'tempo', kind: 'single',
        label: 'Comparado ao seu jeito anterior, quanto tempo a SpaceNode economiza por imagem de apresentação?',
        options: [
          { id: '2h+', label: 'Mais de 2 horas' },
          { id: '1-2h', label: 'De 1 a 2 horas' },
          { id: '<1h', label: 'Menos de 1 hora' },
          { id: 'zero', label: 'Não economiza' },
          { id: 'perde', label: 'Gasto mais tempo' },
        ],
      },
    ],
  },
  {
    id: 'falta',
    title: 'O que falta.',
    lead: 'O que faria você produzir mais, em menos tempo.',
    questions: [
      {
        id: 'prioridades', kind: 'multi', max: 3,
        label: 'Escolha até três itens que mais ajudariam no seu dia a dia.',
        options: [
          { id: 'lote', label: 'Gerar várias variações ou vistas de uma vez' },
          { id: 'consistencia', label: 'Manter o mesmo estilo e os mesmos materiais em todas as vistas de um projeto' },
          { id: 'predefinicoes', label: 'Salvar meus estilos e configurações preferidas' },
          { id: 'projetos', label: 'Organizar por projeto e por cliente' },
          { id: 'comparar', label: 'Comparar versões lado a lado' },
          { id: 'objetos', label: 'Trocar um objeto só (o sofá, o piso, a luminária)' },
          { id: 'biblioteca', label: 'Biblioteca de materiais e móveis de marcas reais' },
          { id: 'cliente', label: 'Mandar ao cliente por link, com aprovação e comentários' },
          { id: 'prancha', label: 'Montar prancha ou apresentação em PDF' },
          { id: 'formatos', label: 'Exportar em formatos prontos (Instagram, impressão, prancha)' },
          { id: 'aviso', label: 'Ser avisado quando a imagem ficar pronta' },
          { id: 'plugins', label: 'Plugin para Revit, Archicad, Rhino ou Blender' },
          { id: 'video', label: 'Vídeos mais longos, com percurso pelo projeto' },
          { id: 'celular', label: 'Usar bem pelo celular' },
          { id: OTHER, label: 'Outra coisa' },
        ],
      },
      {
        id: 'fora', kind: 'multi', exclusive: 'nada',
        label: 'Que parte do trabalho de imagem você ainda faz fora da SpaceNode?',
        options: [
          { id: 'pos', label: 'Pós-produção no Photoshop' },
          { id: 'render', label: 'Render tradicional (V-Ray, Enscape, Lumion, D5)' },
          { id: 'prancha', label: 'Montagem de prancha (InDesign, Canva, PowerPoint)' },
          { id: 'video', label: 'Edição de vídeo' },
          { id: 'planta', label: 'Planta humanizada' },
          { id: 'cor', label: 'Ajuste de cor e de luz' },
          { id: OTHER, label: 'Outra' },
          { id: 'nada', label: 'Nada, faço tudo aqui' },
        ],
      },
      {
        id: 'varinha', kind: 'text', maxLength: 2000, rows: 3,
        label: 'Se a SpaceNode pudesse fazer uma coisa nova amanhã, o que seria?',
        hint: 'Pense no que ainda toma tempo no seu escritório.',
      },
    ],
  },
  {
    id: 'valor',
    title: 'O valor.',
    lead: 'Perguntas que repetimos a cada rodada, para medir a evolução.',
    questions: [
      {
        id: 'nps', kind: 'scale', required: true, min: 0, max: 10,
        minLabel: 'Nada provável', maxLabel: 'Muito provável',
        label: 'De 0 a 10, quanto você recomendaria a SpaceNode a um colega?',
      },
      {
        id: 'nps_motivo', kind: 'text', maxLength: 1500, rows: 2,
        label: 'O que pesou nessa nota?',
      },
      {
        id: 'sem_spacenode', kind: 'single',
        label: 'Se a SpaceNode deixasse de existir amanhã, como seria para você?',
        options: [
          { id: 'muita', label: 'Faria muita falta' },
          { id: 'pouca', label: 'Faria um pouco de falta' },
          { id: 'nenhuma', label: 'Não faria falta' },
          { id: 'nao-uso', label: 'Já não uso' },
        ],
      },
      {
        id: 'preco', kind: 'single',
        label: 'O que você recebe vale os nodes que gasta?',
        options: [
          { id: 'vale-mais', label: 'Vale mais do que custa' },
          { id: 'justo', label: 'Está justo' },
          { id: 'caro', label: 'Está caro' },
          { id: 'nao-sei', label: 'Não sei avaliar' },
        ],
      },
    ],
  },
  {
    id: 'fim',
    title: 'Para terminar.',
    lead: 'Obrigado pelo tempo. É daqui que sai o que vem depois.',
    questions: [
      {
        id: 'conversa', kind: 'single',
        label: 'Topa uma conversa de 20 minutos por vídeo, mostrando o seu fluxo?',
        options: [
          { id: 'sim', label: 'Topo, podem me chamar' },
          { id: 'nao', label: 'Prefiro só a ficha' },
        ],
      },
      {
        id: 'extra', kind: 'text', maxLength: 2000, rows: 3,
        label: 'Algo mais que a gente precisa saber?',
      },
    ],
  },
]

export const BETA_FEEDBACK_QUESTIONS: Question[] = BETA_FEEDBACK_SECTIONS.flatMap(s => s.questions)

export const questionById = (id: string): Question | undefined =>
  BETA_FEEDBACK_QUESTIONS.find(q => q.id === id)

export const optionLabel = (question: Question, optionId: string): string =>
  ('options' in question ? question.options.find(o => o.id === optionId)?.label : undefined) ?? optionId

/** Respostas como a rota guarda: id da pergunta → valor. Texto de "Outra" vai em otherKey(id). */
export type GridAnswer = Record<string, Record<string, number>>
export type AnswerValue = string | string[] | number | GridAnswer
export type BetaFeedbackAnswers = Record<string, AnswerValue>
