import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'

export type MySubscription = {
  plan_code: string
  plan_name: string
  status: 'trial' | 'active' | 'past_due' | 'cancelled'
  current_period_end: string | null
  access_active: boolean
  days_left: number | null
  pending_request: boolean
}

/** Mensalidade da barbearia (RPC get_my_subscription_v1). null enquanto carrega ou se o banco ainda não tem a Fase 6. */
export function useMySubscription(orgId: string | undefined) {
  const [sub, setSub] = useState<MySubscription | null>(null)
  const [ready, setReady] = useState(false)
  const load = useCallback(async () => {
    if (!orgId) return
    const { data, error } = await supabase.rpc('get_my_subscription_v1', { p_organization_id: orgId })
    setSub(error ? null : ((data ?? [])[0] as MySubscription) ?? null)
    setReady(true)
  }, [orgId])
  useEffect(() => { load() }, [load])
  return { sub, ready, reload: load }
}
