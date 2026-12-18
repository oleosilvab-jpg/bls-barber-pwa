import { useEffect, useState } from 'react'
import { supabase } from './supabase'

/** Barbearias em que a conta logada atua (RPC get_my_organizations_v1). Sem dados de clientes. */
export type MyOrg = {
  organization_id: string
  name: string
  slug: string
  organization_type: 'solo' | 'barbershop'
  role: 'owner' | 'admin' | 'barber'
  professional_id: string | null
  approval_status: 'pending' | 'approved' | 'rejected'
  listed: boolean
  status: string
  barbers_manage_own_appointments: boolean
}

export function useMyOrg(orgId: string | undefined) {
  const [org, setOrg] = useState<MyOrg | null>(null)
  useEffect(() => {
    if (!orgId) return
    let alive = true
    supabase.rpc('get_my_organizations_v1').then(({ data }) => {
      if (!alive) return
      const rows = (data ?? []) as MyOrg[]
      setOrg(rows.find((r) => r.organization_id === orgId) ?? null)
    })
    return () => { alive = false }
  }, [orgId])
  return org
}
