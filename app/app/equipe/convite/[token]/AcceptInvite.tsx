'use client'

// Botão de aceitar o convite, no visual da Equipe 3.0 (pílula branca).
// A rota recusa com mensagem própria quando a equipe já está no limite de
// assentos do plano; o texto vem dela.

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import styles from '../../Equipe.module.css'

export default function AcceptInvite({ token }: { token: string }) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function accept() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/workspaces/invites/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error ?? 'Não foi possível aceitar o convite.')
        setLoading(false)
        return
      }
      router.push('/app/equipe')
      router.refresh()
    } catch {
      setError('Erro de conexão. Tente de novo.')
      setLoading(false)
    }
  }

  return (
    <div>
      <div className={styles.upsellActions}>
        <button type="button" className={styles.cta} onClick={accept} disabled={loading}>
          {loading ? 'Entrando…' : <>Aceitar convite <span aria-hidden="true">→</span></>}
        </button>
        <Link href="/app" className={styles.ghost}>Agora não</Link>
      </div>
      {error && <p className={styles.error} role="alert">{error}</p>}
    </div>
  )
}
