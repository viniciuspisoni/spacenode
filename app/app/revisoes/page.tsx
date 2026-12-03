import { notFound, redirect } from 'next/navigation'
import { revisionAccess, RevisionError } from '@/lib/nodi/revisions/access'
import { RevisionDesk } from './RevisionDesk'
export default async function RevisionsPage({ searchParams }: { searchParams: Promise<{ id?: string; render?: string }> }) {
  try { await revisionAccess() } catch (e) {
    if (e instanceof RevisionError && e.status === 401) redirect('/login')
    if (e instanceof RevisionError) notFound()
    throw e
  }
  const { id, render } = await searchParams
  return <RevisionDesk key={id ?? 'new'} group={id ?? ''} initialRender={render ?? ''} />
}
