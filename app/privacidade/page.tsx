// /privacidade — Política de Privacidade da SpaceNode (LGPD).
//
// Redigida para refletir o tratamento REAL de dados do produto: Supabase
// (auth/banco/storage), Vercel (hospedagem), Google Cloud, fal.ai, BytePlus e
// OpenAI (IA — a BytePlus/ModelArk entrou em 2026-09 com os modelos Seedream,
// via SEEDREAM_ROUTE=ark / EDIT_V3_SEEDREAM_ROUTE=ark, processa em Singapura;
// a OpenAI entrou em 2026-09 com o GPT Image 2.5 do motor Orion, atrás de
// ORION_INTERNAL_ENABLED, processa nos EUA e retém log de abuso por 30 dias),
// Stripe e Asaas (pagamentos; o Asaas entrou em 2026-12 com o plano anual e os
// nodes extras no Pix ou no cartão). Terceiros de marketing (tag do Google Ads + Meta Pixel)
// entram SOMENTE com consentimento explícito — cookie sn_consent, opt-in, ver
// lib/analytics/consent.ts e components/analytics/ConsentBanner.tsx (2026-09-15;
// em 2026-09-19 o aviso virou três categorias — Necessários, Análise e
// desempenho, Marketing e atribuição — e a cláusula 7 passou a descrevê-las).
// Fora isso: cookies essenciais + tema em localStorage + cookie PRÓPRIO de
// atribuição de campanha sn_attribution — first-party, sem dados pessoais,
// citado na cláusula 7 em 2026-07-18. Se outro tracker de terceiro for
// adicionado, a cláusula 7 PRECISA ser atualizada junto.
// E-mail (2026-12-07): novidades e ofertas por e-mail só com opt-in próprio
// (tabela email_preferences, histórico em email_preference_events, texto
// versionado em lib/email/consent.ts) e link de descadastro sem login
// (lib/email/unsubscribe.ts). O Resend, que já enviava os e-mails da conta,
// entrou na lista de operadores (cláusula 5) junto.
import type { Metadata } from 'next'
import Link from 'next/link'
import { LegalShell, LegalSection, P, UL, LI, Strong } from '@/components/legal/LegalShell'
import { LEGAL_CNPJ, LEGAL_NAME, SUPPORT_EMAIL, SUPPORT_PHONE_DISPLAY, SUPPORT_WHATSAPP_URL } from '@/lib/support'

export const metadata: Metadata = {
  title: 'Política de Privacidade · SpaceNode',
  description:
    'Política de Privacidade da SpaceNode — como coletamos, usamos e protegemos seus dados pessoais, em conformidade com a LGPD.',
  robots: { index: true, follow: true },
}

const UPDATED_AT = '7 de dezembro de 2026'

export default function PrivacidadePage() {
  return (
    <LegalShell
      title="Política de Privacidade"
      updatedAt={UPDATED_AT}
      intro={
        <>
          Resumo em linguagem simples: coletamos o necessário para operar a plataforma — seus dados de
          cadastro, as imagens que você envia e registros técnicos de uso. Suas imagens são processadas por
          provedores de IA contratados <Strong>apenas para gerar os seus resultados</Strong>; não usamos seu
          conteúdo para treinar modelos próprios nem vendemos dados. Pagamentos ficam com a Stripe e o Asaas. Cookies
          de marketing de terceiros (Google e Meta) só carregam se você aceitar no aviso de cookies.
          Imagens geradas integralmente com nodes grátis de teste ou cortesia podem ser usadas na
          divulgação da SpaceNode após o seu aceite expresso da autorização da cláusula 8 dos Termos. Este
          resumo não substitui o texto completo abaixo.
        </>
      }
    >
      <LegalSection n={1} title="Quem somos">
        <P>
          Esta Política descreve como a <Strong>{LEGAL_NAME}</Strong>, inscrita no CNPJ sob o nº{' '}
          {LEGAL_CNPJ} (&ldquo;SpaceNode&rdquo;, &ldquo;nós&rdquo;), operadora da plataforma de visualização
          arquitetônica com inteligência artificial disponível em spacenode.app, trata dados pessoais na
          qualidade de <Strong>controladora</Strong>, em conformidade com a Lei Geral de Proteção de Dados —
          LGPD (Lei nº 13.709/2018) e o Marco Civil da Internet (Lei nº 12.965/2014).
        </P>
        <P>
          Ela se aplica a visitantes do site e a usuários da plataforma, e complementa os{' '}
          <Link href="/termos" style={{ color: 'var(--color-text-primary)', textUnderlineOffset: 3 }}>
            Termos de Uso
          </Link>
          .
        </P>
      </LegalSection>

      <LegalSection n={2} title="Quais dados coletamos">
        <UL>
          <LI>
            <Strong>Cadastro:</Strong> nome, e-mail e senha (armazenada de forma criptografada); no login com
            Google, recebemos nome, e-mail e foto de perfil da sua conta Google.
            Na conclusão dos novos cadastros, solicitamos também seu número de WhatsApp e registramos
            suas preferências de contato, a data da escolha e a versão do aviso apresentado.
            Fazemos o mesmo com a sua escolha sobre novidades por e-mail: guardamos o histórico das
            escolhas (data, onde foi feita e versão do aviso) como registro do consentimento.
          </LI>
          <LI>
            <Strong>Conteúdo:</Strong> imagens e materiais que você envia, instruções e configurações de
            geração, e os resultados gerados (imagens e vídeos), organizados em projetos e histórico.
          </LI>
          <LI>
            <Strong>Pagamento:</Strong> processado pela Stripe, na assinatura mensal, e pelo Asaas, no plano
            anual e nos nodes extras. Os dados pedidos na página de pagamento do Asaas (nome, CPF ou CNPJ,
            telefone, endereço e cartão) são informados diretamente a ele. Recebemos identificadores da
            transação e do cliente, plano contratado, forma e status do pagamento —{' '}
            <Strong>não armazenamos o número completo do seu cartão</Strong>.
          </LI>
          <LI>
            <Strong>Uso técnico:</Strong> registros de acesso (endereço IP, data e hora, conforme o art. 15 do
            Marco Civil), identificadores técnicos das gerações, tipo de navegador/dispositivo e métricas de
            consumo de créditos.
          </LI>
          <LI>
            <Strong>Equipe:</Strong> e-mails de pessoas convidadas para o seu workspace.
          </LI>
          <LI>
            <Strong>Preferências:</Strong> configurações de interface, como o tema escolhido.
          </LI>
        </UL>
      </LegalSection>

      <LegalSection n={3} title="Para que usamos e com quais bases legais">
        <UL>
          <LI>
            <Strong>Prestar o serviço</Strong> — gerar visualizações, manter projetos e histórico, processar
            pagamentos e dar suporte (base legal: execução de contrato).
          </LI>
          <LI>
            <Strong>Autenticação e segurança da conta</Strong> (execução de contrato e legítimo interesse).
          </LI>
          <LI>
            <Strong>Prevenção a fraudes e abusos</Strong>, proteção da plataforma e dos usuários (legítimo
            interesse e obrigação legal).
          </LI>
          <LI>
            <Strong>Melhoria do produto</Strong>, com dados de uso considerados de forma agregada (legítimo
            interesse).
          </LI>
          <LI>
            <Strong>Comunicações operacionais</Strong> — confirmações, avisos de conta e de pagamento
            (execução de contrato). Comunicações de novidades e ofertas dependem de consentimento e podem ser
            desativadas a qualquer momento.
            Por e-mail, você escolhe no cadastro, na página Conta ou no aviso do painel se quer receber
            novidades e ofertas; sem essa escolha, não enviamos. Todo e-mail desse tipo traz um link para
            sair da lista, que funciona sem precisar entrar na conta.
            No WhatsApp, você escolhe separadamente se quer receber ajuda para começar e acompanhamento
            de uso, e se quer receber novidades e ofertas. Essas duas escolhas são opcionais e podem ser
            alteradas na página Conta. Informar o número não autoriza automaticamente esses contatos.
          </LI>
          <LI>
            <Strong>Divulgação da SpaceNode</Strong> — publicar imagens geradas integralmente com nodes
            grátis de teste ou cortesia, nas condições da cláusula 8 dos Termos de Uso, mediante aceite
            expresso prévio dessa autorização. A divulgação não inclui dados pessoais identificáveis nem
            conteúdo confidencial; o simples aceite de cookies não autoriza a publicação de imagens.
          </LI>
          <LI>
            <Strong>Cumprimento de obrigações legais</Strong>, fiscais e de ordens de autoridades (obrigação
            legal).
          </LI>
        </UL>
      </LegalSection>

      <LegalSection n={4} title="Suas imagens e a inteligência artificial">
        <P>
          Para gerar os resultados, as imagens e instruções que você envia são transmitidas de forma segura a
          provedores de IA contratados — atualmente Google Cloud (Vertex AI/Gemini), fal.ai, BytePlus
          (plataforma ModelArk, com os modelos Seedream, da ByteDance) e OpenAI (modelos GPT Image) —
          exclusivamente para processar a sua solicitação.
        </P>
        <P>
          Cada solicitação envia ao provedor apenas o necessário para gerá-la: a imagem de origem, a área que
          você selecionou (quando houver) e a instrução de texto correspondente. Não enviamos aos provedores
          de IA seus dados de cadastro, como nome e e-mail. Os provedores mantêm esses arquivos apenas pelo
          tempo necessário para entregar o resultado, conforme os termos de cada um.
        </P>
        <P>
          <Strong>Não usamos o seu conteúdo para treinar modelos de IA próprios</Strong>, e contratamos os
          provedores em modalidades que, conforme os termos deles, não utilizam conteúdo de clientes para
          treinamento de seus modelos. Seus arquivos de origem e projetos são privados por padrão.
          A divulgação de imagens geradas com nodes grátis de teste ou cortesia depende do aceite
          expresso prévio da autorização da cláusula 8 dos Termos de Uso e pode começar imediatamente
          após a geração, sem nova autorização para cada imagem. Imagens anteriores ao aceite, geradas
          com nodes pagos, de assinatura, de indicação ou com saldo misto, e vídeos dependem de
          autorização específica.
        </P>
      </LegalSection>

      <LegalSection n={5} title="Com quem compartilhamos">
        <P>Compartilhamos dados apenas com operadores que sustentam o serviço, no limite de cada finalidade:</P>
        <UL>
          <LI><Strong>Supabase</Strong> — banco de dados, autenticação e armazenamento de arquivos;</LI>
          <LI><Strong>Vercel</Strong> — hospedagem e infraestrutura da aplicação;</LI>
          <LI><Strong>Google Cloud</Strong> e <Strong>fal.ai</Strong> — processamento de IA das suas gerações;</LI>
          <LI><Strong>BytePlus Pte. Ltd.</Strong> (ModelArk, modelos Seedream da ByteDance) — processamento de IA de gerações e edições de imagem;</LI>
          <LI><Strong>OpenAI</Strong> (modelos GPT Image) — processamento de IA de gerações de imagem;</LI>
          <LI><Strong>Stripe</Strong> — processamento de pagamentos da assinatura mensal;</LI>
          <LI><Strong>Asaas</Strong> — processamento de pagamentos no Pix e no cartão (plano anual e nodes extras);</LI>
          <LI><Strong>Resend</Strong> — envio de e-mails, como convites de equipe, avisos da conta e, para quem escolheu recebê-las, novidades e ofertas.</LI>
        </UL>
        <P>
          Esses provedores atuam sob contratos com deveres de proteção de dados. Também podemos compartilhar
          dados quando exigido por lei ou por ordem de autoridade competente. <Strong>Não vendemos dados
          pessoais</Strong> e não compartilhamos seu conteúdo para publicidade de terceiros.
        </P>
        <P>
          As imagens autorizadas para divulgação da SpaceNode podem ser publicadas no site, nas redes
          sociais, em anúncios pagos, apresentações e materiais institucionais da própria Plataforma.
          Essa publicação torna as imagens públicas nesses canais, nos limites da autorização concedida;
          não inclui os arquivos de origem, dados pessoais identificáveis ou conteúdo confidencial.
        </P>
      </LegalSection>

      <LegalSection n={6} title="Transferência internacional">
        <P>
          Os provedores acima processam dados em servidores localizados fora do Brasil — nos Estados Unidos e
          na União Europeia e, no caso da BytePlus, em Singapura. Essas transferências são realizadas com as
          salvaguardas do art. 33 da LGPD, incluindo cláusulas contratuais de proteção de dados e os padrões
          de segurança adotados por esses provedores.
        </P>
        <P>
          Para as imagens processadas pela BytePlus, a transferência limita-se ao conteúdo necessário para
          gerar o resultado (imagem, seleção e instrução), sem dados de identificação da sua conta, e os
          arquivos são mantidos pelo provedor apenas pelo prazo necessário à entrega.
        </P>
        <P>
          As imagens processadas pela OpenAI são tratadas nos Estados Unidos. Conforme os termos da API da
          OpenAI, o conteúdo enviado <Strong>não é usado para treinar os modelos dela</Strong> e é retido por
          até 30 dias apenas para monitoramento de abuso, sendo excluído em seguida. Também aqui enviamos
          somente o necessário para gerar o resultado, sem os seus dados de cadastro.
        </P>
      </LegalSection>

      <LegalSection n={7} title="Cookies e tecnologias locais">
        <P>
          Usamos apenas o essencial para a plataforma funcionar: cookies de sessão para manter você
          autenticado, armazenamento local do navegador para preferências de interface (como o tema) e um
          cookie próprio de atribuição de campanha (<Strong>sn_attribution</Strong>), que guarda por até 90
          dias os parâmetros da campanha que trouxe você ao site (como utm_source e utm_campaign), o
          endereço da página de origem e a data do acesso. Esse cookie é nosso (first-party), não contém
          dados pessoais e não é compartilhado com terceiros.
        </P>
        <P>
          <Strong>Cookies de terceiros só entram com o seu consentimento.</Strong> O aviso de cookies
          separa o que você autoriza em três categorias: <Strong>Necessários</Strong> (sempre ativos — são
          os cookies próprios do parágrafo acima, sem terceiros), <Strong>Análise e desempenho</Strong> e{' '}
          <Strong>Marketing e atribuição</Strong>. Hoje a única categoria com terceiros ativos é a de
          marketing e atribuição, com duas ferramentas de medição de campanha — a tag do Google Ads e o
          Meta Pixel com a API de Conversões —, usadas para medir cadastros e assinaturas vindos de anúncios. Nenhuma das
          duas carrega antes de você liberar essa categoria, em <Strong>Aceitar todos</Strong> ou em{' '}
          <Strong>Minhas opções</Strong>: se você escolher <Strong>Recusar opcionais</Strong>, ou
          simplesmente não escolher, nada é enviado ao Google nem à Meta e o site funciona igual. Sua
          escolha fica guardada por 180 dias no cookie próprio <Strong>sn_consent</Strong> e pode ser
          trocada a qualquer momento — apague os cookies do site e o aviso aparece de novo. Esses
          parceiros podem usar os dados de navegação coletados após o consentimento para medir e
          segmentar publicidade; consulte as políticas do <Strong>Google</Strong> e da{' '}
          <Strong>Meta</Strong> para detalhes.
        </P>
        <P>
          Com marketing autorizado, a confirmação do cadastro também pode ser enviada pelo servidor à
          Meta. Esse envio usa a data do cadastro, um identificador da conta transformado por hash,
          informações do navegador e os identificadores dos cookies de marketing disponíveis. O mesmo
          identificador do evento é usado no navegador e no servidor para evitar contagem duplicada.
          Esse evento não inclui seu nome, e-mail, telefone, imagens ou conteúdo de projetos.
        </P>
      </LegalSection>

      <LegalSection n={8} title="Por quanto tempo guardamos">
        <P>
          Mantemos seus dados enquanto sua conta existir e pelo tempo necessário às finalidades desta
          Política. Após a exclusão da conta, os dados são eliminados ou anonimizados, ressalvados os prazos
          legais — por exemplo, registros de acesso por 6 meses (art. 15 do Marco Civil) e documentos
          fiscais/contratuais pelos prazos da legislação — e a preservação necessária ao exercício regular de
          direitos.
        </P>
      </LegalSection>

      <LegalSection n={9} title="Seus direitos (art. 18 da LGPD)">
        <P>Você pode solicitar, a qualquer momento:</P>
        <UL>
          <LI>confirmação da existência de tratamento e acesso aos seus dados;</LI>
          <LI>correção de dados incompletos, inexatos ou desatualizados;</LI>
          <LI>anonimização, bloqueio ou eliminação de dados desnecessários ou excessivos;</LI>
          <LI>portabilidade, observados os segredos comercial e industrial;</LI>
          <LI>informação sobre com quem compartilhamos seus dados;</LI>
          <LI>revogação do consentimento e oposição a tratamentos baseados em legítimo interesse;</LI>
          <LI>eliminação dos dados tratados com base no seu consentimento.</LI>
        </UL>
        <P>
          Para exercer seus direitos, fale com a gente pelos canais da cláusula 12. Responderemos nos prazos
          da LGPD. Para revogar a autorização de divulgação de imagens, utilize esses mesmos canais;
          após o pedido, interromperemos novos usos e retiraremos as imagens dos canais sob nosso
          controle. Você também pode apresentar petição à Autoridade Nacional de Proteção de Dados (ANPD).
        </P>
      </LegalSection>

      <LegalSection n={10} title="Segurança">
        <P>
          Adotamos medidas técnicas e organizacionais compatíveis com o mercado para proteger seus dados —
          como criptografia em trânsito, controle de acesso e isolamento de dados por usuário. Nenhum sistema
          é absolutamente seguro; em caso de incidente de segurança com risco relevante aos titulares,
          comunicaremos você e a ANPD nos termos da LGPD.
        </P>
      </LegalSection>

      <LegalSection n={11} title="Menores de idade">
        <P>
          A plataforma destina-se a maiores de 18 anos. Não coletamos intencionalmente dados de menores; se
          identificarmos uma conta nessa condição, ela será encerrada e os dados eliminados.
        </P>
      </LegalSection>

      <LegalSection n={12} title="Encarregado e contato">
        <P>
          Solicitações sobre dados pessoais podem ser enviadas ao nosso canal de privacidade:{' '}
          <a href={`mailto:${SUPPORT_EMAIL}`} style={{ color: 'var(--color-text-primary)', textUnderlineOffset: 3 }}>
            {SUPPORT_EMAIL}
          </a>{' '}
          (assunto &ldquo;Privacidade&rdquo;) ou WhatsApp{' '}
          <a href={SUPPORT_WHATSAPP_URL} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--color-text-primary)', textUnderlineOffset: 3 }}>
            {SUPPORT_PHONE_DISPLAY}
          </a>
          .
        </P>
      </LegalSection>

      <LegalSection n={13} title="Alterações desta Política">
        <P>
          Podemos atualizar esta Política para refletir mudanças no serviço ou na legislação. Alterações
          relevantes serão comunicadas por e-mail ou aviso na plataforma. A versão vigente estará sempre
          nesta página, com a data de atualização no topo.
        </P>
      </LegalSection>
    </LegalShell>
  )
}
