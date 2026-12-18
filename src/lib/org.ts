import { useSyncExternalStore } from 'react'

export type OrgChoice = { slug: string; name: string }
const KEY = 'bls.org'
const listeners = new Set<() => void>()
let current: OrgChoice | null = (() => { try { return JSON.parse(localStorage.getItem(KEY) || 'null') } catch { return null } })()

// Endereço da barbearia: blsbarber.com.br/<slug> (ou o link antigo #/b/<slug>).
// Guardado já ao abrir, para sobreviver ao login.
const RESERVED = new Set(['index.html', 'barbearia', 'assets'])
const fromPath = window.location.pathname.match(/^\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/)
const pathSlug = fromPath && !RESERVED.has(fromPath[1]) ? fromPath[1] : null
const direct = window.location.hash.match(/^#\/b\/([a-z0-9-]+)/i)?.[1] ?? (pathSlug && !window.location.hash ? pathSlug : null)
if (direct) {
  const slug = direct.toLowerCase()
  if (!current || current.slug !== slug) {
    current = { slug, name: '' }
    localStorage.setItem(KEY, JSON.stringify(current))
    sessionStorage.removeItem('bls.draft')
  }
  window.history.replaceState(null, '', window.location.pathname + window.location.search + '#/agendar')
}


export function setOrg(o: OrgChoice | null) {
  current = o
  if (o) localStorage.setItem(KEY, JSON.stringify(o)); else localStorage.removeItem(KEY)
  sessionStorage.removeItem('bls.draft')
  listeners.forEach((l) => l())
}

export function useOrg(): OrgChoice | null {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => current)
}

/** Endereço público da barbearia no app do cliente (blsbarber.com.br/<slug>). */
export function publicOrgUrl(slug: string, base = window.location.origin): string {
  return base.replace(/\/$/, '') + '/' + slug
}
