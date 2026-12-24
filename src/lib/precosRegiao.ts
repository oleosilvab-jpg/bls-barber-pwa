import { useCached } from './cache'
import type { Service } from './catalog'
import type { Escolha } from './regiaoCliente'
import { norm } from './regioes'
import { supabase } from './supabase'

/** Resposta de get_area_price_v1. Nulo: a conta não cobra por região. */
export type AreaPrice = { outside: boolean; area: string | null; base: number; amount: number; total: number }

/** Preço de cada serviço na região. Quem calcula é o servidor, com a mesma regra que grava o pedido. */
export function usePrecosDaRegiao(slug: string | undefined, services: Service[], e: Escolha | null, ativo: boolean) {
  const pede = ativo && !!slug && !!e?.city && services.length > 0
  const key = pede ? 'precos|' + JSON.stringify([slug, norm(e.city), norm(e.neighborhood), services.map((s) => [s.id, s.price])]) : null
  const { data, error } = useCached(key, async () => {
    const pares = await Promise.all(services.map(async (s) => {
      const { data, error } = await supabase.rpc('get_area_price_v1', { p_organization_slug: slug, p_service_id: s.id, p_neighborhood: e!.neighborhood ?? '', p_city: e!.city })
      if (error) throw error
      return [s.id, (data ?? null) as AreaPrice | null] as const
    }))
    return Object.fromEntries(pares) as Record<string, AreaPrice | null>
  })
  return { precos: data, falhou: !!error && !data, carregando: pede && !data && !error }
}
