import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'

export type AccountKind = 'owner_barber' | 'owner_team' | 'exclusive'
export type Permissions = {
  manage_own_appointments: boolean
  block_own_hours: boolean
  edit_own_hours: boolean
  view_own_commissions: boolean
  view_own_sales: boolean
  view_clients: boolean
  close_comandas: boolean
  reopen_comandas: boolean
  view_visagismo: boolean
  manage_team: boolean
}

/** Barbearias em que a conta logada atua (RPC get_my_organizations_v2, com volta para a v1). Sem dados de clientes. */
export type MyOrg = {
  organization_id: string
  name: string
  slug: string
  organization_type: 'solo' | 'barbershop'
  account_kind?: AccountKind
  owner_attends?: boolean
  role: 'owner' | 'admin' | 'barber'
  professional_id: string | null
  approval_status: 'pending' | 'approved' | 'rejected'
  listed: boolean
  status: string
  barbers_manage_own_appointments: boolean
  permissions?: Permissions | null
}

export const KIND_LABEL: Record<AccountKind, string> = {
  owner_barber: 'Dono e barbeiro',
  owner_team: 'Barbearia com equipe',
  exclusive: 'BLS Barber Exclusive · a domicílio',
}

export function useMyOrg(orgId: string | undefined) {
  const [org, setOrg] = useState<MyOrg | null>(null)
  const load = useCallback(async () => {
    if (!orgId) return
    let { data, error } = await supabase.rpc('get_my_organizations_v2')
    if (error) ({ data } = await supabase.rpc('get_my_organizations_v1'))
    const rows = (data ?? []) as MyOrg[]
    setOrg(rows.find((r) => r.organization_id === orgId) ?? null)
  }, [orgId])
  useEffect(() => { load() }, [load])
  return org
}

/** Permissões efetivas: gestor pode tudo; barbeiro segue o que o gestor liberou. */
export function permsOf(org: MyOrg | null): Permissions {
  const manager = org?.role === 'owner' || org?.role === 'admin'
  const p = org?.permissions
  return {
    manage_own_appointments: manager || (p?.manage_own_appointments ?? org?.barbers_manage_own_appointments ?? false),
    block_own_hours: manager || (p?.block_own_hours ?? false),
    edit_own_hours: manager || (p?.edit_own_hours ?? false),
    view_own_commissions: manager || (p?.view_own_commissions ?? false),
    view_own_sales: manager || (p?.view_own_sales ?? false),
    view_clients: manager || (p?.view_clients ?? false),
    close_comandas: manager || (p?.close_comandas ?? true),
    reopen_comandas: manager || (p?.reopen_comandas ?? false),
    view_visagismo: manager || (p?.view_visagismo ?? false),
    manage_team: manager,
  }
}
