import { useSyncExternalStore } from 'react'

export type OrgChoice = { slug: string; name: string }
const KEY = 'bls.org'
const listeners = new Set<() => void>()
let current: OrgChoice | null = (() => { try { return JSON.parse(localStorage.getItem(KEY) || 'null') } catch { return null } })()

export function setOrg(o: OrgChoice | null) {
  current = o
  if (o) localStorage.setItem(KEY, JSON.stringify(o)); else localStorage.removeItem(KEY)
  sessionStorage.removeItem('bls.draft')
  listeners.forEach((l) => l())
}

export function useOrg(): OrgChoice | null {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => current)
}
