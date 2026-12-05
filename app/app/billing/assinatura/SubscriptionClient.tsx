'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { SELLABLE_PLANS, type PaidPlanId } from '@/lib/plans'
import { getPlanDisplayName } from '@/lib/plan-display'
import { supportWhatsAppUrl } from '@/lib/support'
import { NODES_GRACE_COPY } from '@/lib/billing/nodes'
import type { AsaasMonthlyView } from '@/lib/asaas/subscription-view'

/** Uma cobrança da assinatura, já traduzida para a tela. */
export interface ChargeRow {
  id:         string
  /** AAAA-MM-DD */
  dueDate:    string | null
  value:      number | null
  status:     string
  overdue:    boolean
  invoiceUrl: string | null
  receiptUrl: string | null
}

interface Props {
  subscription: AsaasMonthlyView | null
  /** null = a API do Asaas não respondeu. */
  charges:      ChargeRow[] | null
  /** Voltou de um checkout de troca (`?asaas=ok`). */
  returned:     boolean
}

const BRL = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** ISO → dd/mm/aaaa no horário de Brasília. AAAA-MM-DD → dd/mm/aaaa. */
function day(value: string | null | undefined): string {
  if (!value) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-')
    return `${d}/${m}/${y}`
  }
  return new Date(value).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
}

const BRANDS: Record<string, string> = {
  VISA: 'Visa', MASTERCARD: 'Mastercard', ELO: 'Elo', AMEX: 'Amex', HIPERCARD: 'Hipercard',
  DINERS: 'Diners', DISCOVER: 'Discover', JCB: 'JCB', CABAL: 'Cabal',
}

type Busy = null | 'cancel' | 'card' | 'plan'

export function SubscriptionClient({ subscription: sub, charges, returned }: Props) {
  const router = useRouter()
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [newPlan, setNewPlan] = useState<PaidPlanId | ''>('')

  const post = async (payload: Record<string, unknown>) => {
    const res = await fetch('/api/asaas/subscription', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (res.status === 401) {
      window.location.href = `/login?next=${encodeURIComponent('/app/billing/assinatura')}`
      return null
    }
    return await res.json() as { url?: string; error?: string; status?: string }
  }

  const replace = async (kind: 'card' | 'plan', planId?: PaidPlanId) => {
    setBusy(kind); setError(null)
    const r = await post({ action: 'replace', ...(planId ? { planId } : {}) })
    if (!r) return
    if (r.error || !r.url) { setError(r.error ?? 'Não foi possível abrir o pagamento.'); setBusy(null); return }
    window.location.assign(r.url)
  }

  const cancel = async () => {
    setBusy('cancel'); setError(null)
    const r = await post({ action: 'cancel' })
    if (!r) return
    if (r.error) { setError(r.error); setBusy(null); return }
    setConfirmCancel(false); setBusy(null)
    router.refresh()
  }

  const wrap: React.CSSProperties = {
    flex: 1, height: '100%', overflowY: 'auto',
    fontFamily: "'Geist', system-ui, sans-serif", letterSpacing: '-0.011em',
  }

  if (!sub) {
    return (
      <div style={wrap}>
        <div style={{ maxWidth: 720, margin: '0 auto', padding: '64px 32px 96px' }}>
          <div className="spn-field-label">assinatura</div>
          <div className="spn-glass" style={{ borderRadius: 'var(--r-card)', padding: '18px 20px', marginTop: 12, fontSize: 13, lineHeight: 1.6, color: 'var(--color-text-secondary)' }}>
            Você não tem uma assinatura mensal ativa por aqui.{' '}
            <button onClick={() => router.push('/app/billing')} className="spn-ghost" style={{ marginLeft: 6, padding: '6px 12px' }}>
              Ver planos
            </button>
          </div>
        </div>
      </div>
    )
  }

  const planName = getPlanDisplayName(sub.planId)
  const card = sub.cardLast4 ? `${BRANDS[sub.cardBrand ?? ''] ?? sub.cardBrand ?? 'Cartão'} •••• ${sub.cardLast4}` : null
  // Quando a próxima cobrança vence: o fim do período pago; antes da 1ª, o
  // vencimento marcado; em atraso, hoje (uma troca de cartão cobra na hora).
  const nextCharge = sub.status === 'past_due' ? null : sub.currentPeriodEnd ?? sub.nextDueDate
  const otherPlans = SELLABLE_PLANS.filter((p) => p.id !== sub.planId)

  const statusLine =
    sub.status === 'active'    ? `Ativa · renova em ${day(sub.currentPeriodEnd)}`
    : sub.status === 'pending' ? `Aguardando a 1ª cobrança, em ${day(sub.nextDueDate)}`
    : sub.status === 'canceling' ? `Renovação cancelada · o plano vale até ${day(sub.currentPeriodEnd)}`
    : 'Cobrança em atraso'

  return (
    <div style={wrap}>
      <div style={{ maxWidth: 720, margin: '0 auto', padding: '64px 32px 96px', display: 'grid', gap: 28 }}>

        <button onClick={() => router.push('/app/billing')} style={{
          justifySelf: 'start', background: 'none', border: 'none', padding: 0, cursor: 'pointer',
          fontSize: 12, color: 'var(--color-text-tertiary)', fontFamily: 'inherit',
        }}>
          ← Planos e saldo
        </button>

        {returned && (
          <div className="spn-glass" style={{ borderRadius: 'var(--r-card)', padding: '14px 18px', fontSize: 13, lineHeight: 1.6 }}>
            Recebemos a troca. Em alguns segundos a assinatura nova aparece aqui, e a
            anterior é encerrada sozinha, sem cobrança dupla. Se não mudar, atualize a página.
          </div>
        )}

        {sub.status === 'past_due' && (
          <div style={{
            borderRadius: 'var(--r-card)', padding: '16px 18px', fontSize: 13, lineHeight: 1.6,
            border: '0.5px solid var(--color-error)', color: 'var(--color-text-primary)',
          }}>
            A cobrança de {day(sub.pastDueSince)} não passou no cartão. Pague até{' '}
            <strong>{day(sub.pastDueDeadline)}</strong> para manter o {planName}; depois disso o
            plano volta ao gratuito.
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
              {sub.pastDueInvoiceUrl && (
                <a href={sub.pastDueInvoiceUrl} target="_blank" rel="noopener noreferrer" className="spn-cta"
                  style={{ textDecoration: 'none', padding: '10px 14px' }}>
                  Pagar a cobrança
                </a>
              )}
              <button className="spn-ghost" onClick={() => replace('card')} disabled={busy !== null} style={{ padding: '10px 14px' }}>
                {busy === 'card' ? 'Abrindo…' : 'Usar outro cartão'}
              </button>
            </div>
          </div>
        )}

        <section style={{ display: 'grid', gap: 12 }}>
          <div className="spn-field-label">assinatura</div>
          <div className="spn-glass" style={{ borderRadius: 'var(--r-card)', padding: '20px 22px', display: 'grid', gap: 6 }}>
            <div style={{ fontSize: 20, fontWeight: 560, letterSpacing: '-0.02em' }}>
              {planName} · {BRL(sub.valueCents / 100)}/mês
            </div>
            <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>{statusLine}</div>
            {card && <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>{card}</div>}
          </div>
        </section>

        <section style={{ display: 'grid', gap: 12 }}>
          <div className="spn-field-label">ações</div>
          <div className="spn-glass" style={{ borderRadius: 'var(--r-card)', padding: '18px 20px', display: 'grid', gap: 18 }}>

            {sub.status === 'canceling' ? (
              <div style={{ display: 'grid', gap: 8 }}>
                <div style={{ fontSize: 13, lineHeight: 1.6, color: 'var(--color-text-secondary)' }}>
                  Quer continuar? Ao reativar, você cadastra o cartão de novo e a próxima
                  cobrança fica para {day(sub.currentPeriodEnd)}, quando o período pago acabar.
                </div>
                <button className="spn-cta" onClick={() => replace('card')} disabled={busy !== null} style={{ justifySelf: 'start' }}>
                  {busy === 'card' ? 'Abrindo…' : 'Reativar a assinatura'}
                </button>
              </div>
            ) : (
              <>
                {sub.status !== 'past_due' && (
                  <div style={{ display: 'grid', gap: 8 }}>
                    <div style={{ fontSize: 13, lineHeight: 1.6, color: 'var(--color-text-secondary)' }}>
                      Trocar o cartão abre a página de pagamento do Asaas. A próxima cobrança
                      {nextCharge ? `, em ${day(nextCharge)},` : ''} já sai no cartão novo; nada é cobrado antes.
                    </div>
                    <button className="spn-ghost" onClick={() => replace('card')} disabled={busy !== null} style={{ justifySelf: 'start', padding: '10px 14px' }}>
                      {busy === 'card' ? 'Abrindo…' : 'Trocar o cartão'}
                    </button>
                  </div>
                )}

                <div style={{ display: 'grid', gap: 8 }}>
                  <div style={{ fontSize: 13, lineHeight: 1.6, color: 'var(--color-text-secondary)' }}>
                    {nextCharge
                      ? `O plano novo começa na próxima cobrança, em ${day(nextCharge)}. Até lá, segue o ${planName}.`
                      : 'O plano novo começa assim que o pagamento for aprovado.'}
                  </div>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                    <select
                      aria-label="Plano novo"
                      value={newPlan}
                      onChange={(e) => setNewPlan(e.target.value as PaidPlanId | '')}
                      className="spn-ghost"
                      style={{ padding: '10px 12px', fontFamily: 'inherit' }}
                    >
                      <option value="">Escolha o plano</option>
                      {otherPlans.map((p) => (
                        <option key={p.id} value={p.id}>{p.name} · {BRL(p.monthlyPrice)}/mês · {p.nodes.toLocaleString('pt-BR')} nodes</option>
                      ))}
                    </select>
                    <button
                      className="spn-ghost"
                      onClick={() => newPlan && replace('plan', newPlan)}
                      disabled={busy !== null || !newPlan}
                      style={{ padding: '10px 14px' }}
                    >
                      {busy === 'plan' ? 'Abrindo…' : 'Trocar de plano'}
                    </button>
                  </div>
                </div>

                <div style={{ display: 'grid', gap: 8, borderTop: '0.5px solid var(--color-border)', paddingTop: 16 }}>
                  {!confirmCancel ? (
                    <button
                      onClick={() => setConfirmCancel(true)}
                      disabled={busy !== null}
                      style={{
                        justifySelf: 'start', background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                        fontSize: 12, color: 'var(--color-text-secondary)', fontFamily: 'inherit',
                        textDecoration: 'underline', textUnderlineOffset: 2,
                      }}
                    >
                      Cancelar a renovação
                    </button>
                  ) : (
                    <>
                      <div style={{ fontSize: 13, lineHeight: 1.6, color: 'var(--color-text-secondary)' }}>
                        {sub.status === 'pending'
                          ? 'A assinatura ainda não foi cobrada: ela é encerrada agora, sem cobrança.'
                          : `Nenhuma cobrança nova. O ${planName} continua até ${day(sub.currentPeriodEnd)}; depois, a conta volta ao plano gratuito. ${NODES_GRACE_COPY} Os nodes extras não mudam.`}
                      </div>
                      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                        <button className="spn-ghost" onClick={cancel} disabled={busy !== null} style={{ padding: '10px 14px' }}>
                          {busy === 'cancel' ? 'Cancelando…' : 'Confirmar o cancelamento'}
                        </button>
                        <button className="spn-ghost" onClick={() => setConfirmCancel(false)} disabled={busy !== null} style={{ padding: '10px 14px' }}>
                          Manter a assinatura
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </>
            )}

            {error && <div className="spn-error">{error}</div>}
          </div>
        </section>

        <section style={{ display: 'grid', gap: 12 }}>
          <div className="spn-field-label">cobranças</div>
          <div className="spn-glass" style={{ borderRadius: 'var(--r-card)', padding: '6px 20px' }}>
            {charges === null ? (
              <div style={{ padding: '14px 0', fontSize: 12.5, color: 'var(--color-text-tertiary)' }}>
                Não foi possível carregar as cobranças agora. Atualize a página em instantes.
              </div>
            ) : charges.length === 0 ? (
              <div style={{ padding: '14px 0', fontSize: 12.5, color: 'var(--color-text-tertiary)' }}>
                Nenhuma cobrança ainda.
              </div>
            ) : charges.map((c, i) => (
              <div key={c.id} style={{
                display: 'flex', alignItems: 'center', gap: 12, padding: '12px 0', fontSize: 12.5,
                borderTop: i === 0 ? 'none' : '0.5px solid var(--color-border)',
              }}>
                <span style={{ minWidth: 84, fontVariantNumeric: 'tabular-nums' }}>{day(c.dueDate)}</span>
                <span style={{ minWidth: 90, fontVariantNumeric: 'tabular-nums' }}>{c.value !== null ? BRL(c.value) : ''}</span>
                <span style={{ color: c.overdue ? 'var(--color-error)' : 'var(--color-text-tertiary)' }}>{c.status}</span>
                <span style={{ marginLeft: 'auto', display: 'flex', gap: 12 }}>
                  {c.receiptUrl ? (
                    <a href={c.receiptUrl} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--color-text-secondary)' }}>Recibo</a>
                  ) : c.invoiceUrl ? (
                    <a href={c.invoiceUrl} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--color-text-secondary)' }}>
                      {c.overdue ? 'Pagar' : 'Fatura'}
                    </a>
                  ) : null}
                </span>
              </div>
            ))}
          </div>
          <p style={{ fontSize: 11, color: 'var(--color-text-quaternary)', lineHeight: 1.7 }}>
            Cobranças pelo Asaas, no cartão. Dúvidas sobre uma cobrança?{' '}
            <a href={supportWhatsAppUrl('Oi! Tenho uma dúvida sobre a cobrança da minha assinatura da SpaceNode.')}
              target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>
              Fale com o suporte
            </a>.
          </p>
        </section>
      </div>
    </div>
  )
}
