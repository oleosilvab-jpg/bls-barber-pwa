import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { esquecerRegiao } from './lib/regiaoCliente'
import { supabase } from './lib/supabase'

type Membership = { organization_id: string; role: 'owner' | 'admin' | 'barber' }

type AuthState = {
  ready: boolean
  session: Session | null
  membership: Membership | null
  /** true depois que a busca do vínculo terminou (membership pode continuar null). */
  membershipReady: boolean
  refreshMembership: () => Promise<void>
  isManager: boolean
  recovering: boolean
  clearRecovering: () => void
  signOut: () => Promise<void>
}

const Ctx = createContext<AuthState>(null as unknown as AuthState)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [session, setSession] = useState<Session | null>(null)
  const [membership, setMembership] = useState<Membership | null>(null)
  const [membershipReady, setMembershipReady] = useState(false)
  const [recovering, setRecovering] = useState(false)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setReady(true)
    })
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s)
      if (event === 'PASSWORD_RECOVERY') setRecovering(true)
    })
    return () => data.subscription.unsubscribe()
  }, [])

  const uid = session?.user.id
  const loadMembership = useCallback(async () => {
    if (!uid) { setMembership(null); setMembershipReady(false); return }
    const { data } = await supabase
      .from('organization_members')
      .select('organization_id, role')
      .eq('user_id', uid)
      .eq('status', 'active')
    const rows = (data ?? []) as Membership[]
    setMembership(rows.find((r) => r.role === 'owner' || r.role === 'admin') ?? rows[0] ?? null)
    setMembershipReady(true)
  }, [uid])
  useEffect(() => { loadMembership() }, [loadMembership])

  const value: AuthState = {
    ready,
    session,
    membership,
    membershipReady,
    refreshMembership: loadMembership,
    isManager: !!membership && (membership.role === 'owner' || membership.role === 'admin'),
    recovering,
    clearRecovering: () => setRecovering(false),
    signOut: async () => { await supabase.auth.signOut(); esquecerRegiao(); setMembership(null) },
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export const useAuth = () => useContext(Ctx)
