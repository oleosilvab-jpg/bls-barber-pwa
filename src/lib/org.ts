import { useSyncExternalStore } from 'react'
import './mudancaEndereco.ts' // antes de ler o endereço da barbearia: pode trocar de site
import { DEMO } from './demo'
import { siteCliente } from './siteLinks'

export type OrgChoice = { slug: string; name: string }
const KEY = 'bls.org'
/** Barbearia aberta por link direto: não passa pela escolha da região. Vale até escolher outra. */
const LINK_KEY = 'bls.org.link'
const listeners = new Set<() => void>()
let current: OrgChoice | null = (() => { try { return JSON.parse(localStorage.getItem(KEY) || 'null') } catch { return null } })()

// Endereço da barbearia: blsbarber.com.br/<slug> (ou o link antigo #/b/<slug>).
// Guardado já ao abrir, para sobreviver ao login.
const RESERVED = new Set(['index.html', 'conta', 'barbearia', 'adm', 'exclusive', 'assets'])
// Links de WhatsApp já enviados apontam para /conta: abre Meus horários (não é o endereço de uma barbearia).
if (/^\/conta\/?$/.test(window.location.pathname) && !window.location.hash) window.history.replaceState(null, '', '/' + window.location.search + '#/conta')
const fromPath = window.location.pathname.match(/^\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/)
const pathSlug = fromPath && !RESERVED.has(fromPath[1]) ? fromPath[1] : null
const direct = window.location.hash.match(/^#\/b\/([a-z0-9-]+)/i)?.[1] ?? (pathSlug && !window.location.hash ? pathSlug : null)
if (direct) {
  const slug = direct.toLowerCase()
  localStorage.setItem(LINK_KEY, slug)
  if (!current || current.slug !== slug) {
    current = { slug, name: '' }
    localStorage.setItem(KEY, JSON.stringify(current))
    sessionStorage.removeItem('bls.draft')
  }
  window.history.replaceState(null, '', window.location.pathname + window.location.search + '#/agendar')
} else if (current && !window.location.hash && /^\/(index\.html)?$/.test(window.location.pathname)) {
  // Abriu o app de novo: quem já escolheu uma barbearia cai na página dela. O Início (#/) é sempre a lista.
  window.history.replaceState(null, '', window.location.pathname + window.location.search + '#/perfil')
}

// Endereço próprio da barbearia: o app é só dela, sem lista de barbearias para onde voltar.
let ownHost = false

export function setOrg(o: OrgChoice | null) {
  current = o
  localStorage.removeItem(LINK_KEY)
  if (o) localStorage.setItem(KEY, JSON.stringify(o)); else localStorage.removeItem(KEY)
  sessionStorage.removeItem('bls.draft')
  listeners.forEach((l) => l())
}

export function useOrg(): OrgChoice | null {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => current)
}

/** A barbearia aberta veio de um link direto dela. */
export const veioPorLink = () => !!current && localStorage.getItem(LINK_KEY) === current.slug

export function useOwnHost(): boolean {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => ownHost)
}

/** Endereço público da barbearia no app do cliente (blsbarber.com.br/<slug>). */
export function publicOrgUrl(slug: string, base = siteCliente()): string {
  return base.replace(/\/$/, '') + '/' + slug
}

// Subdomínio (slug.blsbarber.com.br) ou domínio próprio White Label: o banco diz qual barbearia é,
// e só responde por domínios verificados pela equipe BLS.
const PLATFORM_HOSTS = /(^localhost$)|(^127\.)|(\.vercel\.app$)|(^(www\.)?blsbarber\.com\.br$)/
export async function resolveHostOrg(rpc: (host: string) => Promise<string | null>) {
  const host = window.location.hostname.toLowerCase()
  // Na demonstração, o White Label abre como no endereço próprio da barbearia.
  if (DEMO !== 'white' && (PLATFORM_HOSTS.test(host) || direct)) return
  const slug = await rpc(host)
  if (!slug) return
  ownHost = true
  if (current?.slug !== slug) setOrg({ slug, name: '' })
  else listeners.forEach((l) => l())
}
