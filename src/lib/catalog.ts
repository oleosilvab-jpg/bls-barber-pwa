import { useEffect, useState } from 'react'
import { ORG_SLUG, supabase, errorMessage } from './supabase'

export type Service = { id: string; name: string; price: number; duration_minutes: number }
export type Professional = { id: string; display_name: string; professional_type: string }
export type Catalog = {
  organization: { name: string; slug: string; organization_type: string }
  professionals: Professional[]
  services: Service[]
}

const KEY = 'bls.catalog'

export function useCatalog() {
  const [catalog, setCatalog] = useState<Catalog | null>(() => {
    try { return JSON.parse(localStorage.getItem(KEY) || 'null') } catch { return null }
  })
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    supabase.rpc('get_public_booking_catalog', { p_organization_slug: ORG_SLUG }).then(({ data, error }) => {
      if (error) { setError(errorMessage(error)); return }
      if (!data) { setError('Barbearia não encontrada.'); return }
      setCatalog(data as Catalog)
      localStorage.setItem(KEY, JSON.stringify(data))
    })
  }, [])
  return { catalog, error }
}
