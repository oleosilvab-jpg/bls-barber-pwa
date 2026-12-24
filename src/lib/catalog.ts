import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { sameData } from './cache'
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

/** Sem catálogo: barbearia inexistente ou indisponível (mensalidade vencida). */
class NoCatalog extends Error {
  notFound: boolean
  constructor(message: string, notFound: boolean) { super(message); this.notFound = notFound }
}

type State = { catalog: Catalog | null; error: string | null; notFound: boolean }
type Entry = { state: State; at: number; pending: Promise<void> | null; startedAt: number; listeners: Set<() => void> }
const NONE: State = { catalog: null, error: null, notFound: false }
/** Por quanto tempo o catálogo conferido no servidor vale sem consultar de novo, ao trocar de tela. */
const FRESH = 60_000
/** Consulta parada há mais que isto não segura a próxima. */
const STUCK = 10_000
const entries = new Map<string, Entry>()
const storageKey = (slug: string) => 'bls.catalog.' + slug

/** Um registro por barbearia, dividido por todas as telas. Começa com o que ficou guardado no aparelho. */
function entry(slug: string): Entry {
  let e = entries.get(slug)
  if (!e) {
    let catalog: Catalog | null = null
    try { catalog = JSON.parse(localStorage.getItem(storageKey(slug)) || 'null') } catch { /* guardado com defeito: busca de novo */ }
    entries.set(slug, e = { state: catalog ? { ...NONE, catalog } : NONE, at: 0, pending: null, startedAt: 0, listeners: new Set() })
  }
  return e
}
function setState(e: Entry, state: State) { e.state = state; e.listeners.forEach((l) => l()) }

async function fetchCatalog(slug: string): Promise<Catalog> {
  const { data, error } = await supabase.rpc('get_public_booking_catalog', { p_organization_slug: slug })
  if (error) throw error
  if (data) return data as Catalog
  const { data: st } = await supabase.rpc('get_public_org_status_v1', { p_organization_slug: slug })
  const s = st as { name: string; available: boolean } | null
  throw new NoCatalog(s && !s.available
    ? `${s.name} está indisponível no momento para agendamentos. Escolha outra barbearia ou tente mais tarde.`
    : 'Barbearia não encontrada.', !s)
}

function load(slug: string) {
  const e = entry(slug), now = Date.now()
  if ((e.pending && now - e.startedAt < STUCK) || now - e.at < FRESH) return
  if (e.state.error) setState(e, { ...e.state, error: null, notFound: false })
  e.startedAt = now
  const mine: Promise<void> = fetchCatalog(slug).then((data) => {
    if (e.pending !== mine) return
    e.at = Date.now()
    try { localStorage.setItem(storageKey(slug), JSON.stringify(data)) } catch { /* sem espaço: segue só na memória */ }
    // Nada mudou: mantém o mesmo objeto, para a tela não ser redesenhada à toa.
    if (!sameData(e.state.catalog, data) || e.state.error) setState(e, { catalog: data, error: null, notFound: false })
  }, (error) => {
    if (e.pending !== mine) return
    const gone = error instanceof NoCatalog
    if (gone) localStorage.removeItem(storageKey(slug))
    setState(e, { catalog: gone ? null : e.state.catalog, error: errorMessage(error), notFound: gone && error.notFound })
  }).finally(() => { if (e.pending === mine) e.pending = null })
  e.pending = mine
}

export function useCatalog(slug: string | undefined): State {
  const subscribe = useCallback((l: () => void) => {
    if (!slug) return () => {}
    const e = entry(slug)
    e.listeners.add(l)
    return () => {
      e.listeners.delete(l)
      // Ninguém mais vendo: o erro não fica para a próxima vez que a barbearia for aberta.
      if (!e.listeners.size && e.state.error) e.state = { ...e.state, error: null, notFound: false }
    }
  }, [slug])
  const state = useSyncExternalStore(subscribe, () => (slug ? entry(slug).state : NONE))
  useEffect(() => { if (slug) load(slug) }, [slug])
  return state
}
