import { DEMO } from './demo'
import { sitePro } from './siteLinks'
import { supabase } from './supabase'

/** salon = conta do BLS Salon PRO (app próprio em /salon/). */
export type AppKind = 'pro' | 'exclusive' | 'adm' | 'salon'
export const APP_PATH: Record<AppKind, string> = { pro: '/barbearia/', exclusive: '/exclusive/', adm: '/adm/', salon: '/salon/' }
export const PRODUCT_LABEL: Record<AppKind, string> = { pro: 'BLS Barber PRO', exclusive: 'BLS Barber Exclusive', adm: 'BLS Barber ADM', salon: 'BLS Salon PRO' }

type Product = 'barber_pro' | 'barber_exclusive' | 'salon_pro'
const FROM_PRODUCT: Record<Product, AppKind> = { barber_pro: 'pro', barber_exclusive: 'exclusive', salon_pro: 'salon' }

/**
 * Em qual app esta conta está cadastrada: Exclusive (a domicílio), Pro (barbearia), Salon ou ADM (equipe BLS).
 * null = conta de cliente, sem cadastro profissional. Quem decide é o banco (get_my_product_v1: cada e-mail
 * profissional pertence a um produto só); se a função não responder, cai na regra antiga pelas empresas da conta.
 */
export async function appOfUser(): Promise<AppKind | null> {
  const { data: p, error: pe } = await supabase.rpc('get_my_product_v1')
  if (!pe && p) {
    const { product, is_bls_staff } = p as { product: Product | null; is_bls_staff: boolean }
    if (product && FROM_PRODUCT[product]) return FROM_PRODUCT[product]
    if (is_bls_staff) {
      // Equipe BLS pode também ter barbearia própria: o cadastro profissional vem antes do ADM.
      const own = await appFromOrgs()
      return own ?? 'adm'
    }
    return appFromOrgs()
  }
  const own = await appFromOrgs()
  if (own) return own
  const { data: adm } = await supabase.rpc('am_i_bls_admin')
  return adm === true ? 'adm' : null
}

async function appFromOrgs(): Promise<AppKind | null> {
  let { data, error } = await supabase.rpc('get_my_organizations_v2')
  if (error) ({ data } = await supabase.rpc('get_my_organizations_v1'))
  const orgs = (data ?? []) as { account_kind?: string; organization_type?: string; status?: string }[]
  const org = orgs.find((o) => o.status !== 'removed') ?? orgs[0]
  if (!org) return null
  return (org.account_kind ? org.account_kind === 'exclusive' : org.organization_type === 'solo') ? 'exclusive' : 'pro'
}

/** Abre o app certo da conta (troca de endereço, sem recarregar se já estiver nele). */
export function goToApp(kind: AppKind) {
  if (DEMO) return // cada visão da demonstração já abre no app certo
  if (!location.pathname.startsWith(APP_PATH[kind].replace(/\/$/, ''))) location.replace(sitePro() + APP_PATH[kind])
}
