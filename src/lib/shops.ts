import { refresh, useCached } from './cache'
import type { Catalog } from './catalog'
import { ORG_SLUG, supabase } from './supabase'

export type Shop = { name: string; slug: string; organization_type: string; account_kind?: string; city: string | null; region: string | null; areas?: string[] | null }
export type Kind = 'all' | 'fixed' | 'home'

const key = (q: string, kind: Kind) => `barbearias|${kind}|${q}`

async function fetchShops(q: string, kind: Kind): Promise<Shop[]> {
  let { data, error } = await supabase.rpc('search_public_organizations_v2', { p_query: q, p_kind: kind })
  if (error && /search_public_organizations_v2|schema cache/i.test(error.message)) {
    ({ data, error } = await supabase.rpc('search_public_organizations', { p_query: q }))
    if (!error && kind !== 'all') data = (data ?? []).filter((x: Shop) => (kind === 'home') === (x.organization_type === 'solo'))
  }
  if (!error) return (data ?? []) as Shop[]
  // Enquanto a busca não existe no banco, mostra a barbearia padrão.
  if (/search_public_organizations|function|schema cache/i.test(error.message)) {
    const { data: cat } = await supabase.rpc('get_public_booking_catalog', { p_organization_slug: ORG_SLUG })
    const o = (cat as Catalog | null)?.organization
    const list: Shop[] = o ? [{ name: o.name, slug: o.slug, organization_type: o.organization_type, city: null, region: null }] : []
    return list.filter((s) => !q || s.name.toLowerCase().includes(q.toLowerCase()))
  }
  throw error
}

/** Deixa a lista do Início pronta em segundo plano. */
export const preloadShops = () => refresh(key('', 'all'), () => fetchShops('', 'all'), 60_000)
export const useShops = (q: string, kind: Kind) => useCached(key(q, kind), () => fetchShops(q, kind))
