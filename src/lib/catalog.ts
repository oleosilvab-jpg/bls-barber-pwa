import { useEffect, useState } from 'react'
import { supabase, errorMessage } from './supabase'

export type Service = { id: string; name: string; price: number; duration_minutes: number }
export type Professional = { id: string; display_name: string; professional_type: string }
export type Catalog = {
  organization: { name: string; slug: string; organization_type: string }
  professionals: Professional[]
  services: Service[]
}

export function useCatalog(slug: string | undefined) {
  const KEY = 'bls.catalog.' + slug
  const [catalog, setCatalog] = useState<Catalog | null>(() => {
    try { return JSON.parse(localStorage.getItem(KEY) || 'null') } catch { return null }
  })
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!slug) return
    try { setCatalog(JSON.parse(localStorage.getItem(KEY) || 'null')) } catch { setCatalog(null) }
    setError(null)
    supabase.rpc('get_public_booking_catalog', { p_organization_slug: slug }).then(({ data, error }) => {
      if (error) { setError(errorMessage(error)); return }
      if (!data) { setError('Barbearia não encontrada.'); return }
      setCatalog(data as Catalog)
      localStorage.setItem(KEY, JSON.stringify(data))
    })
  }, [slug]) // eslint-disable-line react-hooks/exhaustive-deps
  return { catalog, error }
}
