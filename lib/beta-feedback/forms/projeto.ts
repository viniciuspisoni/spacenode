// Check-in do projeto: a segunda ficha do grupo beta (08/12/2026).
//
// Pedido do dono: uma ficha "focada durante o período e após a finalização da
// renderização de um projeto", usada toda semana ou a cada quinze dias pelas
// equipes. Por isso é curta (3 minutos, quase tudo em toque) e se repete:
//   - Durante: facilidade de produzir as imagens do projeto (CES, 1 a 7, a
//     medida que repete a cada check-in), fidelidade ao modelo, coerência entre
//     as vistas, retrabalho e o que atrasou.
//   - A entrega (só com o projeto entregue): quanto da entrega saiu daqui, o que
//     foi feito fora, como o cliente recebeu e quanto tempo levou.
//   - A equipe (só com mais de uma pessoa no projeto): padrão do escritório e o
//     que faltou para trabalhar junto.
// Sem NPS aqui: perguntar recomendação toda semana cansa e não muda tão rápido.

import { AGREE, OTHER, type FeedbackFormDef, type Section } from '../form'

const sections: Section[] = [
  {
    id: 'projeto',
    title: 'O projeto.',
    lead: 'Um check-in por projeto. Trabalhou em mais de um? Mande um para cada.',
    questions: [
      {
        id: 'projeto', kind: 'project', required: true,
        label: 'Qual projeto?',
        hint: 'A pasta do Histórico onde estão as imagens dele.',
      },
      {
        id: 'fase', kind: 'single', required: true,
        label: 'Em que fase ele está?',
        options: [
          { id: 'andamento', label: 'Renderizando, ainda em andamento' },
          { id: 'entregue', label: 'Imagens entregues ao cliente' },
          { id: 'pausado', label: 'Parado, esperando o cliente ou o projeto' },
        ],
      },
      {
        id: 'tipo', kind: 'single',
        label: 'Que tipo de projeto?',
        options: [
          { id: 'interiores', label: 'Interiores' },
          { id: 'residencial', label: 'Casa ou edifício residencial' },
          { id: 'comercial', label: 'Comercial ou corporativo' },
          { id: 'incorporacao', label: 'Incorporação ou lançamento' },
          { id: 'paisagismo', label: 'Paisagismo' },
          { id: OTHER, label: 'Outro' },
        ],
      },
      {
        id: 'pessoas', kind: 'single',
        label: 'Quantas pessoas geraram imagens dele neste período?',
        options: [
          { id: '1', label: 'Só eu' },
          { id: '2', label: 'Duas' },
          { id: '3+', label: 'Três ou mais' },
        ],
      },
    ],
  },
  {
    id: 'durante',
    title: 'Durante.',
    lead: 'Como foi produzir as imagens deste projeto no período.',
    questions: [
      {
        id: 'facilidade', kind: 'scale', required: true, ...AGREE,
        label: 'Produzir as imagens deste projeto na SpaceNode foi fácil.',
      },
      {
        id: 'fidelidade', kind: 'scale', min: 1, max: 5, minLabel: 'Nada', maxLabel: 'Totalmente',
        label: 'As imagens respeitaram o modelo (geometria, proporções, aberturas)?',
      },
      {
        id: 'coerencia', kind: 'scale', min: 1, max: 5, minLabel: 'Nada', maxLabel: 'Totalmente',
        label: 'As vistas ficaram coerentes entre si (mesmos materiais, luz e mobiliário)?',
      },
      {
        id: 'tentativas', kind: 'single',
        label: 'Quantas gerações, em média, por imagem aproveitada?',
        options: [
          { id: '1', label: 'Uma' },
          { id: '2-3', label: '2 ou 3' },
          { id: '4-6', label: '4 a 6' },
          { id: '7+', label: 'Mais de 6' },
        ],
      },
      {
        id: 'atrasos', kind: 'multi', exclusive: 'nada',
        label: 'O que atrasou neste período?',
        hint: 'Marque tudo que pesou.',
        options: [
          { id: 'geometria', label: 'O resultado mudou a geometria ou as proporções' },
          { id: 'materiais', label: 'Materiais, cores ou luz diferentes do pedido' },
          { id: 'coerencia', label: 'Manter as vistas iguais entre si' },
          { id: 'mascara', label: 'Ajustar só uma área no Editar' },
          { id: 'motor', label: 'Escolher o motor ou a configuração' },
          { id: 'espera', label: 'Esperar a geração' },
          { id: 'erro', label: 'Erro ou geração que falhou' },
          { id: 'nodes', label: 'Nodes acabando no meio do projeto' },
          { id: 'organizar', label: 'Organizar e achar as imagens do projeto' },
          { id: 'equipe', label: 'Combinar o trabalho com a equipe' },
          { id: 'nada', label: 'Nada atrasou' },
        ],
      },
      {
        id: 'atraso_texto', kind: 'text', maxLength: 1500, rows: 3,
        label: 'O que mais tomou tempo neste período?',
        placeholder: 'Ex.: refazer a cozinha seis vezes até a bancada ficar certa.',
      },
    ],
  },
  {
    id: 'entrega',
    title: 'A entrega.',
    lead: 'Só para projeto entregue: o que aconteceu depois.',
    when: { question: 'fase', in: ['entregue'] },
    questions: [
      {
        id: 'imagens', kind: 'single',
        label: 'Quantas imagens foram para o cliente?',
        options: [
          { id: '1-3', label: '1 a 3' },
          { id: '4-8', label: '4 a 8' },
          { id: '9-15', label: '9 a 15' },
          { id: '16+', label: 'Mais de 15' },
        ],
      },
      {
        id: 'aproveitamento', kind: 'single',
        label: 'Quantas delas saíram da SpaceNode?',
        options: [
          { id: 'todas', label: 'Todas' },
          { id: 'maioria', label: 'A maioria' },
          { id: 'metade', label: 'Metade' },
          { id: 'poucas', label: 'Poucas' },
          { id: 'nenhuma', label: 'Nenhuma' },
        ],
      },
      {
        id: 'fora', kind: 'multi', exclusive: 'nada',
        label: 'O que precisou fazer fora da SpaceNode para entregar?',
        options: [
          { id: 'pos', label: 'Pós-produção no Photoshop' },
          { id: 'render', label: 'Render tradicional (V-Ray, Enscape, Lumion, D5)' },
          { id: 'prancha', label: 'Montar a prancha ou a apresentação' },
          { id: 'video', label: 'Edição de vídeo' },
          { id: OTHER, label: 'Outra coisa' },
          { id: 'nada', label: 'Nada, entreguei direto' },
        ],
      },
      {
        id: 'cliente', kind: 'single',
        label: 'Como o cliente recebeu as imagens?',
        options: [
          { id: 'aprovou', label: 'Aprovou de primeira' },
          { id: 'ajustes', label: 'Pediu ajustes pequenos' },
          { id: 'refazer', label: 'Pediu para refazer' },
          { id: 'nao-viu', label: 'Ainda não viu' },
        ],
      },
      {
        id: 'horas', kind: 'single',
        label: 'Quanto tempo foi gasto com as imagens deste projeto, somando todo mundo?',
        options: [
          { id: '<2h', label: 'Menos de 2 horas' },
          { id: '2-5h', label: '2 a 5 horas' },
          { id: '5-10h', label: '5 a 10 horas' },
          { id: '10h+', label: 'Mais de 10 horas' },
        ],
      },
      {
        id: 'nota_entrega', kind: 'scale', min: 1, max: 5, minLabel: 'Ruim', maxLabel: 'Excelente',
        label: 'Que nota você dá para as imagens entregues?',
      },
    ],
  },
  {
    id: 'equipe',
    title: 'A equipe.',
    lead: 'Para projeto feito por mais de uma pessoa.',
    when: { question: 'pessoas', in: ['2', '3+'] },
    questions: [
      {
        id: 'padrao', kind: 'scale', min: 1, max: 5, minLabel: 'Nada', maxLabel: 'Totalmente',
        label: 'As imagens de pessoas diferentes saíram no padrão do escritório?',
      },
      {
        id: 'faltou_equipe', kind: 'multi', exclusive: 'nada',
        label: 'O que faltou para trabalhar em equipe?',
        options: [
          { id: 'pastas', label: 'Pastas do projeto compartilhadas' },
          { id: 'estilos', label: 'Estilos do escritório salvos para todos' },
          { id: 'aprovacao', label: 'Revisão e aprovação antes de ir ao cliente' },
          { id: 'comentarios', label: 'Comentários nas imagens' },
          { id: 'consumo', label: 'Saber quantos nodes cada projeto consumiu' },
          { id: 'permissoes', label: 'Controlar quem gera e quanto' },
          { id: 'nada', label: 'Nada faltou' },
        ],
      },
    ],
  },
  {
    id: 'proxima',
    title: 'Para a próxima.',
    lead: 'Uma ideia vale mais que uma nota.',
    questions: [
      {
        id: 'melhoria', kind: 'text', maxLength: 1500, rows: 3,
        label: 'Uma coisa que teria deixado este projeto mais rápido.',
      },
    ],
  },
]

export const PROJETO_FORM: FeedbackFormDef = {
  id: 'projeto',
  version: 1,
  name: 'Check-in do projeto',
  summary: 'Toda semana ou a cada quinze dias. Como foram as imagens de um projeto.',
  minutes: 3,
  eyebrow: 'Grupo beta · Check-in do projeto',
  title: 'Como foi o projeto.',
  subtitle: 'Durante e depois das imagens.',
  lead: 'Uns 3 minutos. O que atrasou enquanto você renderizava e, se já entregou, o que aconteceu depois.',
  thanks: { title: 'Check-in feito.', subtitle: 'Até o próximo.', lead: 'Com um check-in por período dá para ver o que melhora de verdade de uma semana para outra. Trabalhou em outro projeto? Mande um para ele também.', again: 'Fazer o check-in de outro projeto' },
  sections,
}
