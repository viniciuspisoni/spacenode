// /termos — Termos de Uso da SpaceNode.
//
// Conteúdo redigido para refletir o produto real (planos/nodes de
// lib/plans.ts e lib/extra-nodes.ts, Stripe e Asaas, workspaces, provedores de IA) e
// proteger o operador: natureza ilustrativa das imagens (cláusulas 8–9),
// indenização por conteúdo de terceiros (7), limitação de responsabilidade
// (14) e arrependimento nos termos do CDC (6).
//
// TODO(dono): se quiser fixar a comarca do foro (cláusula 17), trocar
// "comarca da sede" pela cidade registrada no CNPJ.

import type { Metadata } from 'next'
import Link from 'next/link'
import { LegalShell, LegalSection, P, UL, LI, Callout, Strong } from '@/components/legal/LegalShell'
import { LEGAL_CNPJ, LEGAL_NAME, SUPPORT_EMAIL, SUPPORT_PHONE_DISPLAY, SUPPORT_WHATSAPP_URL } from '@/lib/support'
import { MOTION_PLAN_ENABLED } from '@/lib/plans'
import {
  EXTRA_NODES_VALIDITY_MONTHS,
  EXTRA_NODES_VALIDITY_MONTHS_WRITTEN,
  NODES_GRACE_DAYS,
  NODES_GRACE_DAYS_WRITTEN,
  NODES_RULE_EFFECTIVE_LABEL,
} from '@/lib/billing/nodes'

export const metadata: Metadata = {
  title: 'Termos de Uso · SpaceNode',
  description:
    'Termos de Uso da SpaceNode — condições para uso da plataforma de visualização arquitetônica com IA: planos, créditos, direitos sobre imagens e responsabilidades.',
  robots: { index: true, follow: true },
}

// A última atualização é a regra de nodes de dezembro/2026: a data é a da
// vigência dela, a mesma constante que o código usa (lib/billing/nodes.ts).
const UPDATED_AT = NODES_RULE_EFFECTIVE_LABEL

export default function TermosPage() {
  return (
    <LegalShell
      title="Termos de Uso"
      updatedAt={UPDATED_AT}
      intro={
        <>
          Resumo em linguagem simples: a SpaceNode gera <Strong>visualizações arquitetônicas com IA</Strong> a
          partir do material que você envia. As imagens geradas são suas, mas têm natureza{' '}
          <Strong>ilustrativa</Strong> — não substituem projeto técnico nem responsabilidade profissional.
          Imagens geradas integralmente com <Strong>nodes grátis de teste ou cortesia</Strong> podem ser
          usadas imediatamente na divulgação da SpaceNode, após o seu <Strong>aceite expresso da
          autorização da cláusula 8</Strong>.
          Os créditos do plano renovam todo mês e <Strong>acumulam enquanto a assinatura estiver
          ativa</Strong>; quando ela termina, ao fim do período pago, o saldo do plano expira
          (assinaturas iniciadas antes de {UPDATED_AT} mantêm o saldo por mais {NODES_GRACE_DAYS} dias).
          Nodes extras comprados a partir dessa data valem {EXTRA_NODES_VALIDITY_MONTHS} meses. O plano
          anual é pago antecipadamente. Este resumo não substitui o texto completo abaixo.
        </>
      }
    >
      <LegalSection n={1} title="Aceitação">
        <P>
          Estes Termos de Uso (&ldquo;Termos&rdquo;) regulam o acesso e o uso da plataforma SpaceNode
          (&ldquo;Plataforma&rdquo;), disponível em spacenode.app e operada por{' '}
          <Strong>{LEGAL_NAME}</Strong>, inscrita no CNPJ sob o nº {LEGAL_CNPJ}
          (&ldquo;SpaceNode&rdquo;, &ldquo;nós&rdquo;). Ao criar uma conta,
          acessar ou usar a Plataforma, você (&ldquo;Usuário&rdquo;) declara que leu, compreendeu e aceita
          integralmente estes Termos e a{' '}
          <Link href="/privacidade" style={{ color: 'var(--color-text-primary)', textUnderlineOffset: 3 }}>
            Política de Privacidade
          </Link>
          . Se você não concorda, não utilize a Plataforma.
        </P>
        <P>
          Se você usa a Plataforma em nome de um escritório, empresa ou equipe, declara ter poderes para
          vinculá-los a estes Termos, que se aplicam a todos os membros do seu workspace.
        </P>
      </LegalSection>

      <LegalSection n={2} title="O serviço">
        <P>
          A SpaceNode é uma plataforma de visualização arquitetônica assistida por inteligência artificial.
          A partir de imagens, estudos, modelos e instruções fornecidos pelo Usuário, ela gera visualizações,
          edições, ampliações, vídeos e materiais de apresentação.
        </P>
        <P>
          A Plataforma é uma <Strong>ferramenta de apoio visual</Strong> ao trabalho de arquitetos, designers
          e profissionais criativos. Ela não presta serviços de arquitetura ou engenharia, não elabora
          projetos técnicos e não emite documentos com responsabilidade técnica.
        </P>
      </LegalSection>

      <LegalSection n={3} title="Elegibilidade e conta">
        <P>
          Para usar a Plataforma você deve ter 18 anos ou mais e plena capacidade civil. Você se compromete a
          fornecer informações verdadeiras no cadastro e a mantê-las atualizadas.
        </P>
        <P>
          As credenciais de acesso são pessoais e intransferíveis. Você é responsável por toda atividade
          realizada com a sua conta e deve nos notificar imediatamente, pelos canais oficiais, em caso de
          suspeita de uso não autorizado.
        </P>
      </LegalSection>

      <LegalSection n={4} title="Workspaces e equipes">
        <P>
          O titular de um workspace pode convidar membros para colaborar. Os membros consomem o saldo de
          créditos do titular, que permanece o único responsável pela relação contratual, pelos pagamentos e
          pelo cumprimento destes Termos por todos os membros do seu workspace.
        </P>
      </LegalSection>

      <LegalSection n={5} title="Planos e nodes">
        <UL>
          <LI>
            <Strong>Nodes</Strong> são os créditos de uso da Plataforma. Cada geração, edição, ampliação ou
            vídeo consome nodes conforme o motor, a resolução e as opções escolhidas — o custo é exibido
            antes da confirmação.
          </LI>
          <LI>
            Os <Strong>nodes mensais</Strong>, incluídos no plano, <Strong>renovam mensalmente e
            acumulam, sem limite</Strong>: os nodes não utilizados em um ciclo permanecem no saldo e são
            somados aos do ciclo seguinte, enquanto a assinatura estiver ativa.
          </LI>
          <LI>
            <Strong>Encerrada a assinatura</Strong> — por cancelamento, falta de pagamento ou fim do
            período contratado —, o saldo de nodes mensais remanescente <Strong>expira no momento em que
            a assinatura termina</Strong>; no cancelamento, ao fim do período já pago. Não há prazo
            adicional, e o saldo expirado não dá direito a reembolso ou conversão.
          </LI>
          <LI>
            <Strong>Assinaturas iniciadas antes de {UPDATED_AT}</Strong> seguem a regra anterior: encerrada
            a assinatura, o saldo de nodes mensais permanece disponível por{' '}
            <Strong>{NODES_GRACE_DAYS} ({NODES_GRACE_DAYS_WRITTEN}) dias corridos</Strong> contados do fim
            dela e expira depois desse prazo. Se você contratar uma nova assinatura dentro do prazo, o
            saldo acumulado é <Strong>preservado integralmente</Strong>, e a nova assinatura segue a regra
            do item anterior. Vale a data de início da assinatura encerrada: trocas de plano dentro da
            mesma assinatura não mudam essa data, e a passagem do plano mensal para o anual é uma nova
            contratação.
          </LI>
          <LI>
            Os <Strong>nodes extras</Strong> são créditos avulsos, comprados separadamente ou recebidos por
            indicação. Os adquiridos a partir de {UPDATED_AT} <Strong>valem{' '}
            {EXTRA_NODES_VALIDITY_MONTHS} ({EXTRA_NODES_VALIDITY_MONTHS_WRITTEN}) meses</Strong> contados da
            compra ou do recebimento e podem ser usados mesmo sem assinatura ativa até o vencimento;
            vencido o prazo, o saldo remanescente expira, sem direito a reembolso ou conversão. Os
            adquiridos antes dessa data <Strong>não têm prazo de validade</Strong>. A compra de nodes
            extras está disponível para assinantes de plano pago. O consumo utiliza primeiro os nodes
            mensais e, depois, os nodes extras, começando pelos que vencem antes.
          </LI>
          <LI>
            No programa de indicações, quem compartilha seu link recebe <Strong>200 nodes</Strong> quando
            um indicado no Essence paga, <Strong>400 nodes</Strong> no Pro
            {MOTION_PLAN_ENABLED
              ? <>, <Strong>800 nodes</Strong> no Studio ou <Strong>1.600 nodes</Strong> no Motion.</>
              : <> ou <Strong>800 nodes</Strong> no Studio.</>}{' '}
            O mesmo prêmio é concedido a cada renovação efetivamente paga pelo indicado, uma vez
            por ciclo. Cadastro sem pagamento, parcelas não pagas, trocas de plano proporcionais e ciclos
            posteriores ao encerramento da assinatura não geram prêmio. Nodes de indicação são para uso
            na Plataforma e não podem ser convertidos em dinheiro.
          </LI>
          <LI>
            Contas gratuitas podem receber créditos de cortesia, cuja quantidade e disponibilidade podem ser
            alteradas ou descontinuadas a qualquer momento, sem gerar direito adquirido. A autorização
            para divulgar imagens geradas com esses nodes segue as condições da cláusula 8.
          </LI>
          <LI>
            No <Strong>plano anual</Strong>, o valor total é cobrado antecipadamente e o compromisso é de 12
            meses, com os nodes liberados em ciclos mensais. Na desistência dentro do prazo legal
            (cláusula 6), os nodes liberados pelo contrato anual são retirados do saldo; o saldo de nodes
            mensais que restar volta ao prazo que tinha antes da contratação, se havia um, e, caso
            contrário, segue a regra de encerramento deste item.
          </LI>
          <LI>
            Preços, planos e a tabela de consumo por ferramenta podem ser alterados. Alterações não são
            retroativas e serão comunicadas com antecedência razoável. Na atualização de preços de
            15/10/2026, o valor contratado pelos assinantes existentes é mantido enquanto a assinatura
            permanecer ativa. Após o encerramento, uma nova contratação segue a tabela vigente.
          </LI>
        </UL>
      </LegalSection>

      <LegalSection n={6} title="Pagamentos, cancelamento e reembolso">
        <UL>
          <LI>
            Os pagamentos são processados pela <Strong>Stripe</Strong>, na assinatura mensal no cartão, e pelo{' '}
            <Strong>Asaas</Strong>, no plano anual e nos nodes extras, no Pix ou no cartão. Não armazenamos os
            dados completos do seu cartão.
          </LI>
          <LI>
            Você pode cancelar a assinatura a qualquer momento no painel, sem burocracia. O acesso aos
            recursos do plano permanece até o fim do período já pago, e não há novas cobranças. Nesse
            momento o saldo de nodes mensais expira, conforme a cláusula 5 (nas assinaturas iniciadas
            antes de {UPDATED_AT}, ele segue disponível por mais {NODES_GRACE_DAYS} dias).
          </LI>
          <LI>
            No <Strong>plano anual</Strong>, o valor do ano é pago de uma vez, no Pix ou no cartão, à vista ou
            em até 12 parcelas sem juros, e corresponde ao compromisso de 12 meses. O plano anual{' '}
            <Strong>não renova sozinho</Strong>: ao fim dos 12 meses, para continuar, basta contratar de novo.
            Passado o prazo de arrependimento, não há reembolso proporcional dos meses não usados, e as
            parcelas no cartão seguem sendo cobradas normalmente.
          </LI>
          <LI>
            <Strong>Direito de arrependimento:</Strong> em contratações realizadas pela internet, você pode
            desistir em até 7 (sete) dias corridos a contar da contratação, nos termos do art. 49 do Código
            de Defesa do Consumidor, com reembolso do valor pago. No pagamento parcelado, o estorno alcança
            todas as parcelas.
          </LI>
          <LI>
            Fora das hipóteses previstas em lei ou nestes Termos, os valores pagos não são reembolsáveis —
            inclusive nodes não utilizados, mensais ou extras —, na máxima extensão permitida pela legislação.
          </LI>
          <LI>
            Em caso de falha ou estorno de pagamento, os recursos pagos podem ser suspensos até a
            regularização. No estorno ou na contestação de uma compra, os nodes concedidos por ela são
            retirados do saldo.
          </LI>
        </UL>
      </LegalSection>

      <LegalSection n={7} title="Conteúdo do usuário">
        <P>
          Você mantém todos os direitos sobre as imagens, projetos e demais materiais que envia à Plataforma
          (&ldquo;Conteúdo do Usuário&rdquo;). Ao enviá-los, você nos concede uma licença limitada, não
          exclusiva e revogável para armazenar, processar, reproduzir tecnicamente e transmitir esse conteúdo
          aos provedores de tecnologia contratados, exclusivamente na medida necessária para operar a
          Plataforma e prestar o serviço. Os arquivos de origem enviados por você não são utilizados em
          publicidade sem autorização específica. Para as imagens geradas com nodes grátis de teste ou
          cortesia, aplica-se a autorização expressa descrita na cláusula 8.
        </P>
        <P>
          Você declara e garante que possui os direitos necessários sobre todo o conteúdo que envia e que o
          envio e o uso pretendido não violam direitos de terceiros — incluindo direitos autorais, de imagem,
          de propriedade e de confidencialidade. <Strong>Você responde integralmente pelo Conteúdo do
          Usuário</Strong> e concorda em nos manter indenes de reclamações, perdas e despesas (inclusive
          honorários advocatícios) decorrentes de violações causadas pelo seu conteúdo ou pelo seu uso da
          Plataforma em desacordo com estes Termos.
        </P>
      </LegalSection>

      <LegalSection n={8} title="Imagens geradas, uso profissional e divulgação">
        <P>
          Os direitos sobre as imagens e vídeos gerados a partir do seu conteúdo pertencem a você, na máxima
          extensão permitida pela legislação aplicável, para uso em apresentações comerciais, portfólio,
          redes sociais, sites e materiais de apoio ao projeto.
        </P>
        <Callout>
          <Strong>Divulgação de imagens geradas com nodes grátis.</Strong> Mediante o seu aceite expresso
          desta autorização, as imagens geradas integralmente com nodes disponibilizados gratuitamente
          para teste ou cortesia podem ser utilizadas pela SpaceNode <Strong>imediatamente após a
          geração</Strong> para divulgar a própria Plataforma, sem necessidade de solicitar uma nova
          autorização para cada imagem.
        </Callout>
        <P>
          A autorização concede à SpaceNode uma licença não exclusiva, gratuita e de alcance mundial para
          reproduzir, publicar e exibir essas imagens em seu site, redes sociais, anúncios pagos,
          apresentações e materiais institucionais. Permite também recortes, ajustes de formato e inclusão
          da marca SpaceNode, preservando a integridade do conteúdo e os direitos do Usuário. A licença
          vigora até a sua revogação, sem transferir a titularidade da imagem nem impedir o seu próprio uso.
        </P>
        <P>
          Esta autorização abrange somente imagens geradas após o aceite expresso desta cláusula. Não
          abrange arquivos de origem, vídeos, imagens anteriores ao aceite ou imagens geradas com nodes
          pagos, de assinatura, de indicação ou com saldo que combine nodes gratuitos e pagos; nesses
          casos, a divulgação depende de autorização específica. A contratação posterior de um plano não
          altera a origem dos nodes usados na geração.
        </P>
        <P>
          A divulgação não inclui dados pessoais identificáveis, conteúdo confidencial ou materiais que
          violem direitos de terceiros. A licença alcança apenas os direitos que você pode validamente
          autorizar, conforme a cláusula 7. Você pode revogá-la pelos canais da cláusula 18; após o pedido,
          interromperemos novos usos e retiraremos as imagens dos canais sob nosso controle.
        </P>
        <Callout>
          As imagens geradas são <Strong>visualizações conceituais e ilustrativas</Strong>. Elas não
          constituem projeto arquitetônico, projeto executivo, memorial descritivo, levantamento, cálculo ou
          qualquer documento técnico, e <Strong>não substituem a responsabilidade técnica
          profissional</Strong> (ART/RRT) nem dispensam a verificação por profissional habilitado. É sua
          responsabilidade revisar e validar os resultados antes de qualquer uso profissional e comunicar aos
          seus clientes a natureza ilustrativa das imagens.
        </Callout>
      </LegalSection>

      <LegalSection n={9} title="Natureza da inteligência artificial">
        <P>
          A Plataforma utiliza modelos de inteligência artificial, inclusive de provedores terceiros.
          Resultados de IA são probabilísticos: podem variar entre execuções e podem conter imprecisões,
          artefatos ou divergências em relação à imagem base, mesmo com as tecnologias de preservação da
          Plataforma. Não garantimos que um resultado específico atenderá a expectativas estéticas ou de
          fidelidade.
        </P>
        <P>
          Créditos consumidos em gerações tecnicamente concluídas não são restituíveis por insatisfação com o
          resultado. Em caso de falha técnica (geração não entregue ou com defeito comprovado), nosso suporte
          poderá recreditar os nodes correspondentes.
        </P>
      </LegalSection>

      <LegalSection n={10} title="Uso aceitável">
        <P>É proibido usar a Plataforma para:</P>
        <UL>
          <LI>criar, enviar ou distribuir conteúdo ilegal, difamatório, discriminatório ou que viole direitos de terceiros;</LI>
          <LI>gerar imagens de pessoas reais sem autorização, ou conteúdo enganoso apresentado como registro real;</LI>
          <LI>violar direitos autorais, marcas ou segredos de negócio de terceiros;</LI>
          <LI>realizar engenharia reversa, raspagem de dados, acesso automatizado não autorizado ou revenda do serviço;</LI>
          <LI>burlar limites técnicos, de segurança ou de cobrança, inclusive compartilhando contas;</LI>
          <LI>sobrecarregar ou interferir na infraestrutura da Plataforma.</LI>
        </UL>
        <P>
          Podemos recusar o processamento de conteúdo que viole esta cláusula e aplicar as medidas da
          cláusula 12.
        </P>
      </LegalSection>

      <LegalSection n={11} title="Propriedade intelectual da Plataforma">
        <P>
          O software, a marca SpaceNode, a identidade visual, a interface e a tecnologia da Plataforma são
          protegidos por lei e permanecem de nossa titularidade ou de nossos licenciantes. Estes Termos
          concedem apenas uma licença pessoal, limitada e intransferível de uso da Plataforma conforme o
          plano contratado — nenhum outro direito é transferido.
        </P>
      </LegalSection>

      <LegalSection n={12} title="Suspensão e encerramento">
        <P>
          Podemos suspender ou encerrar contas em caso de violação destes Termos, uso fraudulento, risco à
          segurança da Plataforma ou de terceiros, ou exigência legal — quando razoável, mediante notificação
          prévia. Você pode encerrar sua conta a qualquer momento.
        </P>
        <P>
          O encerramento por violação não gera direito a reembolso fora das hipóteses legais. Após o
          encerramento, o acesso a créditos remanescentes, projetos e histórico cessa, observados os prazos
          de retenção descritos na Política de Privacidade.
        </P>
      </LegalSection>

      <LegalSection n={13} title="Disponibilidade, alterações do serviço e cópias">
        <P>
          Trabalhamos para manter a Plataforma disponível e estável, mas não garantimos operação ininterrupta
          ou livre de erros: dependemos de provedores terceiros (infraestrutura de nuvem, modelos de IA,
          meios de pagamento) e realizamos manutenções programadas ou emergenciais.
        </P>
        <P>
          Podemos evoluir, alterar ou descontinuar funcionalidades. Se uma alteração reduzir de forma
          substancial o serviço contratado, você poderá cancelar sem ônus quanto ao período não usufruído.
        </P>
        <P>
          A Plataforma <Strong>não é um serviço de backup</Strong>. Mantenha cópias próprias do seu material
          original e exporte os resultados que considerar importantes.
        </P>
      </LegalSection>

      <LegalSection n={14} title="Limitação de responsabilidade">
        <P>
          Na máxima extensão permitida pela legislação aplicável — e sem afastar direitos do consumidor que
          não possam ser excluídos por lei:
        </P>
        <UL>
          <LI>a Plataforma é fornecida no estado em que se encontra, sem garantias além das legais;</LI>
          <LI>
            não respondemos por danos indiretos, lucros cessantes, perda de chance ou danos decorrentes do
            uso profissional dos resultados em desacordo com a cláusula 8;
          </LI>
          <LI>
            nossa responsabilidade total, por qualquer causa, fica limitada ao valor efetivamente pago por
            você à SpaceNode nos 12 (doze) meses anteriores ao evento.
          </LI>
        </UL>
        <P>Nada nestes Termos exclui responsabilidades que não podem ser excluídas por lei.</P>
      </LegalSection>

      <LegalSection n={15} title="Alterações destes Termos">
        <P>
          Podemos atualizar estes Termos para refletir mudanças no serviço ou na legislação. Alterações
          relevantes serão comunicadas com antecedência razoável, por e-mail ou aviso na Plataforma. O uso
          continuado após a entrada em vigor vale como concordância; se você não concordar, pode cancelar e
          encerrar sua conta.
        </P>
        <P>
          A autorização de divulgação da cláusula 8 exige aceite expresso próprio. O simples uso continuado
          da Plataforma não substitui esse aceite nem autoriza retroativamente imagens já geradas.
        </P>
      </LegalSection>

      <LegalSection n={16} title="Disposições gerais">
        <P>
          A eventual tolerância quanto ao descumprimento de qualquer cláusula não implica renúncia ou
          novação. Se qualquer disposição destes Termos for considerada inválida, as demais permanecem em
          vigor. Estes Termos, junto com a Política de Privacidade, constituem o acordo integral entre você e
          a SpaceNode quanto ao uso da Plataforma.
        </P>
      </LegalSection>

      <LegalSection n={17} title="Lei aplicável e foro">
        <P>
          Estes Termos são regidos pelas leis da República Federativa do Brasil. Para relações de consumo,
          fica assegurado o foro do domicílio do Usuário. Nos demais casos, fica eleito o foro da comarca da
          sede da {LEGAL_NAME}, com renúncia expressa a qualquer outro, por mais privilegiado que seja.
        </P>
      </LegalSection>

      <LegalSection n={18} title="Contato">
        <P>
          Dúvidas sobre estes Termos podem ser enviadas pelos canais oficiais:{' '}
          <a href={`mailto:${SUPPORT_EMAIL}`} style={{ color: 'var(--color-text-primary)', textUnderlineOffset: 3 }}>
            {SUPPORT_EMAIL}
          </a>{' '}
          ou WhatsApp{' '}
          <a href={SUPPORT_WHATSAPP_URL} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--color-text-primary)', textUnderlineOffset: 3 }}>
            {SUPPORT_PHONE_DISPLAY}
          </a>
          .
        </P>
      </LegalSection>
    </LegalShell>
  )
}
