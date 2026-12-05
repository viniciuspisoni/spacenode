import Link from 'next/link'

/**
 * Aviso no app quando a cobrança do mensal do Asaas não passou (régua de
 * cobrança, Fase 2 de docs/ASAAS-MIGRACAO.md). Fica no topo de todas as telas
 * até o pagamento cair ou o prazo acabar. O e-mail da régua é outro canal e
 * só sai com o OK do dono (/admin/cobranca).
 */
export default function BillingPastDueBanner({ deadline }: { deadline: string | null }) {
  const until = deadline
    ? new Date(deadline).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
    : null
  return (
    <div
      role="status"
      className="spn-glass"
      style={{
        position: 'fixed', top: 14, left: '50%', transform: 'translateX(-50%)', zIndex: 40,
        display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', justifyContent: 'center',
        maxWidth: 'calc(100vw - 32px)', padding: '10px 16px', borderRadius: 999,
        border: '0.5px solid var(--color-error)',
        fontFamily: "'Geist', system-ui, sans-serif", fontSize: 12.5, letterSpacing: '-0.005em',
        color: 'var(--color-text-primary)',
      }}
    >
      <span>
        A cobrança da sua assinatura não passou no cartão.
        {until ? ` Pague até ${until} para manter o plano.` : ' Pague para manter o plano.'}
      </span>
      <Link href="/app/billing/assinatura" style={{ color: 'var(--color-text-primary)', fontWeight: 560, textDecoration: 'underline', textUnderlineOffset: 2 }}>
        Resolver
      </Link>
    </div>
  )
}
