# SpaceNode 3.0 — Identidade

Dez/2026. Tela `/app/settings/identity`, editor em
`components/spaces/IdentityEditor.tsx`, regras dos campos em
`lib/spaces/identity-form.ts` (as mesmas no editor e na rota
`PUT /api/users/me/identity`).

## Layout

No molde do Renderizar/Ampliar 3.0 (`spn-tool spn-render-workspace`):

- **Painel de vidro** à esquerda com os campos, e o dock com "Salvar" embaixo.
- **Palco** à direita com a prévia do **link do cliente inteiro**: cabeçalho,
  título com a cor de acento, seção de exemplo e rodapé (site/Instagram,
  mensagem, atribuição). Antes a prévia era só o cabeçalho.
- **Onde aparece**: link do cliente e Pack (tudo); Prancha e Moodboard (só o
  nome do escritório, hoje).
- No celular (`.spn-identity`, abaixo de 900 px) a tela inteira rola:
  formulário e prévia em sequência, sem scroll aninhado.

## O que mudou para o usuário

- **Cor do escritório**: além das 7 sugestões, seletor de cor e campo `#hex`.
  A opção virou "Do projeto / Do escritório".
- **Logo** por clique ou arrastando o arquivo.
- **Erro no próprio campo** (nome vazio, e-mail inválido, link que não abre),
  com contador perto do limite.
- **Site ou Instagram passa a aparecer** no rodapé do link do cliente. Antes o
  campo era gravado e não aparecia em lugar nenhum. Aceita `@perfil`,
  `instagram.com/perfil`, `site.com.br` ou `https://…`; a tela mostra como vai
  aparecer.
- **"Salvar" só acende com alteração**; "desfazer" volta ao que está salvo;
  aviso ao fechar/recarregar a aba com algo não salvo.
- Indicador "X de 5" e "Falta: …" (logo, nome, subtítulo, e-mail, site).
- White-label virou "Atribuição SpaceNode: Mostrar / Remover", com link para
  os planos abaixo do Pro.

## Servidor

- `normalizeIdentityText`: espaços limpos, limites (nome 80, subtítulo 90,
  e-mail 120, site 200, rodapé 160), e-mail válido e minúsculo, social gravado
  como `@perfil` ou `https://…`. Opcional vazio vira `null`. 400 com `field`.
- Cor aceita `#RGB`/`#RRGGBB`, gravada minúscula.
- **White-label por plano no servidor** (`hasWhiteLabel`, Pro/Studio/Office):
  o PUT recusa ligar abaixo do Pro (403) — antes só o editor escondia a opção.
  O link público (`/p/[slug]`) também confere o plano do dono: quem desce de
  plano volta a mostrar "criado com spacenode".

## Em aberto

- Prancha e Moodboard usam só o nome; levar o logo para lá é o próximo passo.
- Sair pela sidebar (navegação interna) não pergunta sobre alteração não
  salva; só fechar/recarregar a aba.
- A prévia do Pack (`PackEditor`) ainda lê `white_label_enabled` sem conferir
  o plano.
