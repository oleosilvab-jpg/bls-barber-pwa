import { useCallback, useEffect, useSyncExternalStore } from 'react'

/**
 * Dados já carregados, guardados enquanto o app está aberto: a tela abre na hora com eles e a consulta roda em segundo plano.
 * Uma consulta por chave de cada vez, mesmo que várias telas peçam o mesmo dado.
 */
export type Cached<T> = { data: T | undefined; error: unknown; loading: boolean }
type Entry = { state: Cached<unknown>; at: number; startedAt: number; seq: number; listeners: Set<() => void> }

const EMPTY: Cached<never> = { data: undefined, error: null, loading: false }
/** Consulta parada há mais que isto (celular que dormiu, rede que caiu) não segura a próxima. */
const STUCK = 10_000
const entries = new Map<string, Entry>()

function entry(key: string): Entry {
  let e = entries.get(key)
  if (!e) entries.set(key, e = { state: EMPTY, at: 0, startedAt: 0, seq: 0, listeners: new Set() })
  return e
}
function set(e: Entry, state: Cached<unknown>) { e.state = state; e.listeners.forEach((l) => l()) }

/** Busca de novo, a menos que já haja uma consulta em andamento ou o dado tenha menos de maxAge ms. Em erro, o dado anterior continua. */
export async function refresh<T>(key: string, fetcher: () => Promise<T>, maxAge = 0): Promise<void> {
  const e = entry(key), now = Date.now()
  if (e.state.loading && now - e.startedAt < STUCK) return
  if (e.at && now - e.at < maxAge) return
  const seq = ++e.seq
  e.startedAt = now
  set(e, { data: e.state.data, error: null, loading: true })
  try {
    const data = await fetcher()
    if (seq !== e.seq) return
    e.at = Date.now()
    // Nada mudou: mantém o mesmo objeto, para a tela não ser redesenhada à toa.
    set(e, { data: sameData(e.state.data, data) ? e.state.data : data, error: null, loading: false })
  } catch (error) {
    if (seq === e.seq) set(e, { data: e.state.data, error, loading: false })
  }
}

export const sameData = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Esquece o dado e ignora a resposta que ainda estiver a caminho. */
export function forget(key: string) {
  const e = entries.get(key)
  if (!e) return
  e.seq++; e.at = 0
  set(e, EMPTY)
}

/** Dado da chave (null = nada a buscar). Ao abrir a tela mostra o que já existe e confere no servidor se passou de maxAge. */
export function useCached<T>(key: string | null, fetcher: () => Promise<T>, maxAge = 0): Cached<T> {
  const subscribe = useCallback((l: () => void) => {
    if (!key) return () => {}
    const e = entry(key)
    e.listeners.add(l)
    return () => { e.listeners.delete(l) }
  }, [key])
  const state = useSyncExternalStore(subscribe, () => (key ? entries.get(key)?.state ?? EMPTY : EMPTY)) as Cached<T>
  // A chave identifica a consulta por completo; o fetcher muda a cada render e não conta.
  useEffect(() => { if (key) refresh(key, fetcher, maxAge) }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return state
}
