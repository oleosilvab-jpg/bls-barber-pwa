import { useEffect, useState } from 'react'
import { supabase, errorMessage } from './supabase'

export type Service = { id: string; name: string; price: number; duration_minutes: number }
export type Professional = { id: string; display_name: string; professional_type: string; photo_path?: string | null; bio?: string | null }
export type Branding = {
  display_name: string | null
  logo_path: string | null
  primary_color: string | null
  secondary_color: string | null
  hide_bls_branding: boolean
}
export type Catalog = {
  /** logo_path e bio: foto (ou logo) e texto curto salvos em Minha Conta. */
  organization: { name: string; slug: string; organization_type: string; logo_path?: string | null; bio?: string | null }
  professionals: Professional[]
  services: Service[]
  /** Só vem quando a barbearia tem White Label ativo. */
  branding?: Branding | null
}

/** URL pública do logotipo guardado no bucket org-logos. */
export function logoUrl(path: string | null | undefined): string | null {
  return path ? supabase.storage.from('org-logos').getPublicUrl(path).data.publicUrl : null
}

/** Tem seção Equipe: mais de um barbeiro, ou um só que já se apresentou. Sem ela, a foto e o texto da conta bastam. */
export function hasTeam(c: Catalog | null | undefined): boolean {
  return !!c && (c.professionals.length > 1 || c.professionals.some((p) => p.photo_path || p.bio))
}

/** Nome que o cliente vê: o de exibição do White Label, senão o cadastrado. */
export function displayName(c: Catalog | null | undefined): string | undefined {
  return c?.branding?.display_name || c?.organization.name
}

export function useCatalog(slug: string | undefined) {
  const KEY = 'bls.catalog.' + slug
  const [catalog, setCatalog] = useState<Catalog | null>(() => {
    try { return JSON.parse(localStorage.getItem(KEY) || 'null') } catch { return null }
  })
  const [error, setError] = useState<string | null>(null)
  const [notFound, setNotFound] = useState(false)
  useEffect(() => {
    if (!slug) return
    try { setCatalog(JSON.parse(localStorage.getItem(KEY) || 'null')) } catch { setCatalog(null) }
    setError(null); setNotFound(false)
    supabase.rpc('get_public_booking_catalog', { p_organization_slug: slug }).then(({ data, error }) => {
      if (error) { setError(errorMessage(error)); return }
      if (!data) {
        // Sem catálogo: barbearia inexistente ou indisponível (mensalidade vencida). Apaga o que estava guardado.
        localStorage.removeItem(KEY); setCatalog(null)
        supabase.rpc('get_public_org_status_v1', { p_organization_slug: slug }).then(({ data: st }) => {
          const s = st as { name: string; available: boolean } | null
          if (!s) setNotFound(true)
          setError(s && !s.available
            ? `${s.name} está indisponível no momento para agendamentos. Escolha outra barbearia ou tente mais tarde.`
            : 'Barbearia não encontrada.')
        })
        return
      }
      setCatalog(data as Catalog)
      localStorage.setItem(KEY, JSON.stringify(data))
    })
  }, [slug]) // eslint-disable-line react-hooks/exhaustive-deps
  return { catalog, error, notFound }
}
