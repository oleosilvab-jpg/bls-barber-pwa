// Região que o cliente escolhe ao entrar: define quais barbearias aparecem e os preços da lista de serviços.
import { useSyncExternalStore } from 'react'
import './demo.ts'
import { norm } from './regioes.ts'
import type { Shop } from './shops'

/** city nula: a pessoa preferiu ver todas. neighborhood nulo: cidade inteira ou bairro que ninguém cadastrou. */
export type Escolha = { city: string | null; neighborhood: string | null }
export type Cidade = { city: string; bairros: string[]; barbearias: number }

type Lugar = { city: string; neighborhood: string | null }
/** Onde a barbearia atende: as regiões cadastradas de quem vai até o cliente; senão, a cidade dela. */
function lugares(s: Shop): Lugar[] {
  if (s.organization_type === 'solo' && s.areas?.length) {
    return s.areas.map((a) => { const [city, bairro] = a.split(' · '); return { city, neighborhood: bairro ?? null } })
  }
  return s.city ? [{ city: s.city, neighborhood: null }] : []
}
/** Cidades com barbearia, sem repetir a mesma cidade escrita de dois jeitos. */
export function cidadesAtendidas(shops: Shop[]): Cidade[] {
  const m = new Map<string, Cidade>()
  for (const s of shops) {
    const contadas = new Set<string>()
    for (const l of lugares(s)) {
      const k = norm(l.city)
      if (!k) continue
      const c = m.get(k) ?? { city: l.city.trim(), bairros: [], barbearias: 0 }
      m.set(k, c)
      if (l.neighborhood && !c.bairros.some((b) => norm(b) === norm(l.neighborhood))) c.bairros.push(l.neighborhood)
      if (!contadas.has(k)) { contadas.add(k); c.barbearias++ }
    }
  }
  const az = (a: string, b: string) => a.localeCompare(b, 'pt-BR')
  return [...m.values()].map((c) => ({ ...c, bairros: c.bairros.sort(az) })).sort((a, b) => az(a.city, b.city))
}
export function atendeRegiao(s: Shop, e: Escolha | null): boolean {
  if (!e?.city) return true
  return lugares(s).some((l) => norm(l.city) === norm(e.city) && (!l.neighborhood || norm(l.neighborhood) === norm(e.neighborhood)))
}
/** O endereço fica na região escolhida? Sem região escolhida, qualquer endereço serve. */
export const naRegiao = (e: Escolha | null, d: { city?: string; neighborhood?: string }) =>
  !e?.city || (norm(d.city) === norm(e.city) && (!e.neighborhood || norm(d.neighborhood) === norm(e.neighborhood)))
export const nomeEscolha = (e: Escolha) => [e.neighborhood, e.city].filter(Boolean).join(', ')

// Guardada no aparelho, por conta. Sair da conta apaga: no próximo login o app pergunta de novo.
const KEY = 'bls.regiao'
type Guardada = Escolha & { uid: string }
const listeners = new Set<() => void>()
let atual: Guardada | null = (() => { try { return JSON.parse(globalThis.localStorage?.getItem(KEY) || 'null') } catch { return null } })()
function gravar(v: Guardada | null) {
  atual = v
  if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY)
  listeners.forEach((l) => l())
}
export const escolherRegiao = (uid: string, e: Escolha) => gravar({ uid, city: e.city, neighborhood: e.neighborhood })
export const esquecerRegiao = () => gravar(null)
export function useRegiao(uid: string | undefined): Escolha | null {
  const v = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => atual)
  return v && v.uid === uid ? v : null
}
