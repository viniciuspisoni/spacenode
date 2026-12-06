import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { internalNextPath } from '@/lib/auth/safe-next-path'

export async function POST(request: Request) {
  const supabase = await createClient()
  await supabase.auth.signOut()
  const { origin } = new URL(request.url)
  // Campo opcional `next`: volta para onde a pessoa estava depois de entrar com
  // outra conta (ex.: convite de equipe aberto na conta errada). Só caminho
  // interno, pelo mesmo validador do ?next= do login.
  const form = await request.formData().catch(() => null)
  const raw = form?.get('next')
  const next = internalNextPath(typeof raw === 'string' ? raw : null)
  const target = next ? `${origin}/login?next=${encodeURIComponent(next)}` : `${origin}/login`
  return NextResponse.redirect(target, { status: 302 })
}
