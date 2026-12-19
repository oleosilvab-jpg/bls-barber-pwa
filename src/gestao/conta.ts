import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { AccountKind, PermissoesBarbeiro } from './types.ts'
import type { LinhaNuvem, Remoto } from './store.ts'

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

/** Ligação da gestão com a tabela public.mgmt_records (RLS: só gestor da barbearia ou admin BLS). */
export function remotoSupabase(orgId: string): Remoto {
  return {
    async carregar() {
      const todas: LinhaNuvem[] = []
      for (let de = 0; ; de += 1000) {
        const { data, error } = await supabase.from('mgmt_records').select('entity, record_id, data')
          .eq('organization_id', orgId).order('created_at').order('record_id').range(de, de + 999)
        if (error) throw new Error(error.message)
        todas.push(...(data as LinhaNuvem[]))
        if (!data || data.length < 1000) return todas
      }
    },
    async salvar(linhas) {
      const { error } = await supabase.from('mgmt_records')
        .upsert(linhas.map((l) => ({ organization_id: orgId, entity: l.entity, record_id: l.record_id, data: l.data })), { onConflict: 'organization_id,entity,record_id' })
      if (error) throw new Error(error.message)
    },
  }
}
