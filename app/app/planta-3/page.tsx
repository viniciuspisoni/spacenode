import { redirect } from 'next/navigation'

// /app/planta-3 era a página de equipe da #417 (comparar Vega, Quasar e
// Antares na tela clássica). Desde 07/12/2026 a Planta Humanizada 3.0 é a tela
// de /app/planta-humanizada-3, aberta a todos; o endereço antigo leva para lá.
// A comparação de motores continua pela rota (version=3 em
// /api/apresentar/humanized-plan) e pelo teste cego em tests/planta3/bench.
export default function Planta3Page() {
  redirect('/app/planta-humanizada-3')
}
