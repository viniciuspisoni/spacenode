'use client'
import { createContext, useContext, type ReactNode } from 'react'
import Link from 'next/link'

const RevisionAccess = createContext(false)

export function RevisionHistory({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  if (!enabled) return children
  return <RevisionAccess.Provider value={true}>
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, minHeight: 0 }}>
      <nav aria-label="Revisões de projeto" style={{ padding: '10px 24px', textAlign: 'right' }}>
        <Link href="/app/revisoes">Nodi Revisões</Link>
      </nav>
      {children}
    </div>
  </RevisionAccess.Provider>
}

export function RevisionEntry({ id }: { id: string }) {
  const enabled = useContext(RevisionAccess)
  if (!enabled) return null
  return <Link className="spn-ghost" href={'/app/revisoes?render=' + encodeURIComponent(id)}>Revisar com Nodi</Link>
}
