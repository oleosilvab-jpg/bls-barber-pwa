import { useSyncExternalStore } from 'react'

export type OrgChoice = { slug: string; name: string }
const KEY = 'bls.org'
const listeners = new Set<() => void>()
let current: OrgChoice | null = (() => { try { return JSON.parse(localStorage.getItem(KEY) || 'null') } catch { return null } })()

// Link direto da barbearia: #/b/<slug>. Guardado já ao abrir, para sobreviver ao login.
const direct = window.location.hash.match(/^#\/b\/([a-z0-9-]+)/i)
if (direct) {
  const slug = direct[1].toLowerCase()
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
