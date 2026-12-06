// Liga a venda pelo Asaas (Fase 1 de docs/ASAAS-MIGRACAO.md): packs de nodes
// e plano anual, no Pix ou no cartão em até 12x. O mensal continua no Stripe.
//
// NEXT_PUBLIC_ porque a tela de planos decide por ele que botão mostrar; o
// valor é inlinado no build, então ligar ou desligar pede um redeploy. O
// servidor também exige a chave da API (lib/asaas/client.ts): flag ligada sem
// chave não abre checkout nenhum.
export const ASAAS_CHECKOUT_ENABLED = process.env.NEXT_PUBLIC_ASAAS_CHECKOUT_ENABLED === '1'
