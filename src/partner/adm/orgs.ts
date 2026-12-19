import { useCallback, useEffect, useState } from 'react'
import { errorMessage, supabase } from '../../lib/supabase'

export type AdmOrg = {
  id: string; name: string; slug: string; organization_type: string; city: string | null; region: string | null
  owner_email: string; status: string; approval_status: 'pending' | 'approved' | 'rejected'; listed: boolean; created_at: string
  services_count: number; hours_count: number
  plan_code?: string | null; plan_status?: string | null; current_period_end?: string | null; access_active?: boolean | null
  request_message?: string | null; request_at?: string | null
}

/** Lista de barbearias do ADM (admin_list_organizations_v4, com volta para as versões antigas). */
export function useAdmOrgs() {
  const [rows, setRows] = useState<AdmOrg[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    let { data, error } = await supabase.rpc('admin_list_organizations_v4')
    if (error && /admin_list_organizations_v4|schema cache/i.test(error.message)) ({ data, error } = await supabase.rpc('admin_list_organizations_v2'))
    if (error && /admin_list_organizations_v2|schema cache/i.test(error.message)) ({ data, error } = await supabase.rpc('admin_list_organizations_v1'))
    setError(error ? errorMessage(error) : null)
    setRows(((data ?? []) as AdmOrg[]).map((r) => ({ ...r, approval_status: r.approval_status ?? (r.listed ? 'approved' : 'pending') })))
  }, [])
  useEffect(() => { load() }, [load])
  return { rows, error, reload: load }
}

export const daysLeft = (end: string | null | undefined) => (end ? Math.ceil((new Date(end).getTime() - Date.now()) / 86400000) : null)
export const dateBR = (d: string | null | undefined) => (d ? new Date(d.length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('pt-BR') : '—')

/** Situação para o selo do cartão. */
export function orgLabel(r: AdmOrg): [string, string] {
  if (r.status !== 'active') return ['rejected', 'Suspensa']
  if (r.approval_status === 'rejected') return ['rejected', 'Recusada']
  if (r.approval_status === 'pending') return ['pending', 'Aguardando aprovação']
  if (r.plan_code && r.access_active === false) return ['rejected', 'Mensalidade vencida']
  const d = daysLeft(r.current_period_end)
  if (d !== null && d <= 5) return ['pending', `Vence em ${d} dia(s)`]
  return ['approved', r.listed ? 'Ativa · na busca' : 'Ativa · fora da busca']
}

/** Ações do ADM sobre uma barbearia (aprovação, busca, suspensão, renovação, plano). */
export function useOrgActions(reload: () => void) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const run = async (id: string, fn: () => PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(id); setError(null)
    const { error } = await fn()
    setBusy(null)
    if (error) setError(errorMessage(error)); else reload()
  }
  return {
    busy, error,
    list: (r: AdmOrg, listed: boolean, status?: 'active' | 'suspended') =>
      run(r.id, () => supabase.rpc('admin_set_organization_listing_v1', { p_organization_id: r.id, p_listed: listed, p_status: status ?? null })),
    approval: (r: AdmOrg, s: 'approved' | 'rejected' | 'pending') => {
      if (s === 'rejected' && !confirm(`Recusar o cadastro de ${r.name}?`)) return
      return run(r.id, () => supabase.rpc('admin_set_organization_approval_v1', { p_organization_id: r.id, p_approval_status: s }))
    },
    renew: (r: AdmOrg) => {
      const days = Number(prompt(`Renovar ${r.name} por quantos dias?`, '30'))
      if (!days) return
      return run(r.id, () => supabase.rpc('admin_renew_subscription_v1', { p_organization_id: r.id, p_days: days }))
    },
    plan: (r: AdmOrg) => run(r.id, () => supabase.rpc('admin_set_organization_plan_v1', {
      p_organization_id: r.id, p_plan_code: r.plan_code === 'white_label' ? 'standard' : 'white_label', p_status: r.plan_status === 'trial' ? 'trial' : 'active',
    })),
  }
}
