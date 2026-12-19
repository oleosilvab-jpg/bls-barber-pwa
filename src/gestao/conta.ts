import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { AccountKind, PermissoesBarbeiro } from './types.ts'

/** Tipo de conta e permissões vindos do cadastro (RPC get_my_organizations_v2, do thread de integração). */
export type ContaGestao = { account_kind: AccountKind | null; owner_attends: boolean | null; role: string; professional_id: string | null; permissions: PermissoesBarbeiro | null }

export function useContaGestao(orgId: string | undefined) {
  const [conta, setConta] = useState<ContaGestao | null>(null)
  useEffect(() => {
    if (!orgId) return
    let alive = true
    supabase.rpc('get_my_organizations_v2').then(({ data, error }) => {
      if (!alive || error) return // sem a v2 aplicada, a gestão segue com o perfil escolhido em Config
      const r = ((data ?? []) as (ContaGestao & { organization_id: string })[]).find((x) => x.organization_id === orgId)
      if (r) setConta(r)
    })
    return () => { alive = false }
  }, [orgId])
  return conta
}
