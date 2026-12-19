import { useEffect, useSyncExternalStore } from 'react'
import { supabase } from './supabase'

// Logo do estabelecimento (cabeçalho do BLS Barber Pro / Exclusive), guardada por barbearia.
const cache = new Map<string, string | null>()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export const logoPublicUrl = (path: string | null | undefined) =>
  path ? supabase.storage.from('org-logos').getPublicUrl(path).data.publicUrl : null

export function setOrgLogo(org: string, path: string | null) { cache.set(org, path); emit() }

/** Caminho da logo no storage (null = sem logo; undefined = carregando). */
export function useOrgLogo(org: string | null | undefined): string | null | undefined {
  const path = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => (org ? cache.get(org) : null))
  useEffect(() => {
    if (!org || cache.has(org)) return
    supabase.from('organizations').select('logo_path').eq('id', org).maybeSingle()
      .then(({ data, error }) => { if (!error) setOrgLogo(org, (data as { logo_path?: string | null } | null)?.logo_path ?? null) })
  }, [org])
  return path
}
