import { supabase } from './supabase'

export type AppKind = 'pro' | 'exclusive' | 'adm'
export const APP_PATH: Record<AppKind, string> = { pro: '/barbearia/', exclusive: '/exclusive/', adm: '/adm/' }

/**
 * Em qual app esta conta está cadastrada: Exclusive (a domicílio), Pro (barbearia) ou ADM (equipe BLS).
 * null = conta de cliente, sem cadastro profissional. O cadastro de profissional vem antes do ADM.
 */
export async function appOfUser(): Promise<AppKind | null> {
  let { data, error } = await supabase.rpc('get_my_organizations_v2')
  if (error) ({ data } = await supabase.rpc('get_my_organizations_v1'))
  const orgs = (data ?? []) as { account_kind?: string; organization_type?: string; status?: string }[]
  const org = orgs.find((o) => o.status !== 'removed') ?? orgs[0]
  if (org) return (org.account_kind ? org.account_kind === 'exclusive' : org.organization_type === 'solo') ? 'exclusive' : 'pro'
  const { data: adm } = await supabase.rpc('am_i_bls_admin')
  return adm === true ? 'adm' : null
}

/** Abre o app certo da conta (troca de endereço, sem recarregar se já estiver nele). */
export function goToApp(kind: AppKind) {
  if (!location.pathname.startsWith(APP_PATH[kind].replace(/\/$/, ''))) location.replace(location.origin + APP_PATH[kind])
}
