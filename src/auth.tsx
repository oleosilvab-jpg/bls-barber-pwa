import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './lib/supabase'

type Membership = { organization_id: string; role: 'owner' | 'admin' | 'barber' }

type AuthState = {
  ready: boolean
  session: Session | null
  membership: Membership | null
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
  useEffect(() => {
    if (!uid) { setMembership(null); return }
    supabase
      .from('organization_members')
      .select('organization_id, role')
      .eq('user_id', uid)
      .eq('status', 'active')
      .then(({ data }) => {
        const rows = (data ?? []) as Membership[]
        setMembership(rows.find((r) => r.role === 'owner' || r.role === 'admin') ?? rows[0] ?? null)
      })
  }, [uid])

  const value: AuthState = {
    ready,
    session,
    membership,
    isManager: !!membership && (membership.role === 'owner' || membership.role === 'admin'),
    recovering,
    clearRecovering: () => setRecovering(false),
    signOut: async () => { await supabase.auth.signOut(); setMembership(null) },
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export const useAuth = () => useContext(Ctx)
