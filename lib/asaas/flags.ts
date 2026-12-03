// Liga a venda pelo Asaas (Fase 1 de docs/ASAAS-MIGRACAO.md): packs de nodes
// e plano anual, no Pix ou no cartão em até 12x. O mensal continua no Stripe.
//
// NEXT_PUBLIC_ porque a tela de planos decide por ele que botão mostrar; o
// valor é inlinado no build, então ligar ou desligar pede um redeploy. O
// servidor também exige a chave da API (lib/asaas/client.ts): flag ligada sem
// chave não abre checkout nenhum.
export const ASAAS_CHECKOUT_ENABLED = process.env.NEXT_PUBLIC_ASAAS_CHECKOUT_ENABLED === '1'

// Fase 2: o MENSAL de quem assina agora sai pelo Asaas, no cartão, pelo
// checkout recorrente. Quem já assina pelo Stripe continua lá. Só vale com a
// Fase 1 ligada (mesma chave, mesmo webhook). Desligada por padrão; ligar
// também pede um redeploy, pelo mesmo motivo da flag acima.
export const ASAAS_MONTHLY_ENABLED =
  ASAAS_CHECKOUT_ENABLED && process.env.NEXT_PUBLIC_ASAAS_MONTHLY_ENABLED === '1'
