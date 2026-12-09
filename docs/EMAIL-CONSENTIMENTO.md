# Novidades por e-mail — consentimento e descadastro

Implementação de 07/12/2026. Antes dela, o único consentimento de marketing
era o de WhatsApp (`customer_contacts`), e a Política de Privacidade dizia que
novidades e ofertas dependem de consentimento. Ou seja: nenhum e-mail de
novidades podia sair. Esta etapa cria a escolha de e-mail; **o envio em si
ainda não existe** (ver "Próximo passo").

## O que a pessoa vê

- **Cadastro** (passo de contato, quando `WHATSAPP_SIGNUP_ENABLED=true`): uma
  terceira opção, desmarcada, "Quero receber novidades e ofertas da SpaceNode
  por e-mail." Marcada ou não, a escolha é gravada (`source = 'signup'`) e a
  pergunta não volta no Dashboard.
- **Dashboard**: para quem ainda não tem escolha registrada (contas antigas, ou
  cadastro sem o passo de contato), uma faixa única "Quer receber novidades e
  ofertas da SpaceNode por e-mail?" com "Quero receber" e "Não, obrigado". As
  duas respostas gravam (`source = 'dashboard'`). Enquanto a pergunta está na
  tela, a faixa de Parcerias espera: um pedido por vez.
- **Conta**: bloco "Novidades por e-mail" com a caixa e "Salvar escolha"
  (`source = 'account'`), a qualquer momento.
- **Link de descadastro** (`/email/descadastrar?u=…&t=…`): página pública, sem
  login. Abrir não descadastra (antivírus e pré-visualizações abrem links); o
  botão "Sair da lista" faz o POST. Link adulterado mostra "Este link não
  funciona mais." com o caminho pela Conta e o e-mail de suporte.

Avisos da conta (pagamento, segurança, convites) não dependem dessa escolha e
continuam chegando — os textos dizem isso.

## Dados

- `public.email_preferences` — uma linha por conta: `marketing_opt_in`,
  `notice_version`, `source` (`signup`, `account`, `dashboard`,
  `unsubscribe_link`), `created_at`, `updated_at`. Sem linha = sem escolha =
  **não envia**.
- `public.email_preference_events` — histórico: cada mudança de escolha ou de
  versão do aviso vira um evento com data do banco. Repetir a mesma escolha não
  cria evento. É a prova do consentimento (quem, quando, onde, qual texto).
- RLS: a pessoa lê só as próprias linhas; `anon` não lê nada; `authenticated`
  não grava direto. Toda gravação passa pelo servidor com o cliente
  administrativo. Os triggers ficam no schema privado `spacenode_contacts`, como
  os do WhatsApp. Excluir a conta apaga as duas tabelas em cascata.
- O texto aceito é versionado em `lib/email/consent.ts`
  (`EMAIL_NOTICE_VERSION = '2026-12-07-v1'`). Se o significado mudar (outro tipo
  de mensagem, outro canal), crie uma versão nova e registre a anterior no
  comentário do arquivo.

## Rotas

- `PUT /api/users/me/email-preferences` — sessão obrigatória, mesma origem,
  JSON de até 512 bytes, exatamente `marketing_opt_in`, `notice_version`
  (versão vigente) e `source` (`signup`, `account` ou `dashboard`). A
  identidade vem só da sessão. Responde `{ok: true}`.
- `POST /api/email/unsubscribe?u=…&t=…` — só descadastra, nunca inscreve. `t` é
  um HMAC-SHA256 do id da conta com `EMAIL_UNSUBSCRIBE_SECRET`; trocar o id não
  funciona. Atende o botão da página (volta com `?feito=1`) e o descadastro em
  um clique do Gmail/Yahoo (RFC 8058, corpo `List-Unsubscribe=One-Click`,
  responde 200). Não há GET: um GET que descadastrasse seria disparado por
  qualquer verificador de links.

## Publicação

1. Aplicar `supabase/migrations/20261207120000_email_marketing_consent.sql` ao
   banco de desenvolvimento e conferir: duas contas, cada uma lê só a sua
   linha; gravar pela Conta cria evento; repetir a mesma escolha não cria.
2. Aplicar ao banco de produção **antes** de publicar o código. (Se o código
   for antes, nada quebra: sem a tabela, cadastro, Dashboard e Conta escondem a
   pergunta. Mas a pergunta só aparece depois da migration.)
3. Na Vercel, criar `EMAIL_UNSUBSCRIBE_SECRET` com 32 caracteres aleatórios ou
   mais (ex.: `openssl rand -base64 48`). Sem ela, os links de descadastro não
   são gerados e **nenhum e-mail de novidades pode sair**. Trocar o segredo
   invalida os links de e-mails já enviados — não troque sem motivo.
4. Conferir `RESEND_FROM` com um domínio verificado no Resend (hoje o padrão é
   o remetente de teste `onboarding@resend.dev`).
5. Publicar. A Política de Privacidade já descreve a escolha de e-mail, o link
   de saída e o Resend como operador.

Aplicada ao banco de desenvolvimento (`spacenode-dev`) em 09/12/2026, como
`email_marketing_consent`. Conferido ali, numa transação desfeita no fim (nada
ficou gravado): repetir a mesma escolha não cria evento (2 eventos para
sim → sim → não → não); a data de criação se mantém; origem desconhecida é
recusada; a conta logada vê só a própria linha e o próprio histórico e não
grava direto; `anon` não lê. O verificador de segurança do Supabase não
apontou nada nas tabelas novas. Produção: pendente.

## Próximo passo: o envio

Ainda não há envio de novidades. Quando houver, cada mensagem precisa:

1. selecionar só contas com `canReceiveMarketingEmail(pref)` verdadeiro
   (linha existente e `marketing_opt_in = true`), lendo a tabela no momento do
   envio, não de uma lista exportada antes;
2. gerar `unsubscribeLinks(NEXT_PUBLIC_APP_URL, userId)` — se vier `null`
   (segredo ausente), **não enviar**;
3. pôr `links.page` no rodapé ("Não quer mais receber? Sair da lista") e
   `unsubscribeHeaders(links.oneClick)` nos cabeçalhos do Resend;
4. respeitar descadastros imediatamente (a próxima leitura já os exclui).

O primeiro uso previsto é o e-mail do programa de Parcerias
(`docs/PARCEIRAS.md`).
