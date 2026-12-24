// "Usar visagismo" (Minha Conta). Guarda a última resposta no aparelho: a aba não pisca ao abrir e vale sem internet.
import { useEffect, useSyncExternalStore } from 'react'
import { supabase } from './supabase'

const chave = (org: string) => 'bls-visagismo:' + org
const ouvintes = new Set<() => void>()
const assinar = (f: () => void) => { ouvintes.add(f); return () => { ouvintes.delete(f) } }
function guardar(org: string, ativo: boolean) {
  localStorage.setItem(chave(org), ativo ? '1' : '0')
  ouvintes.forEach((f) => f())
}

export function useVisagismoAtivo(org: string | undefined): boolean {
  const ativo = useSyncExternalStore(assinar, () => !!org && localStorage.getItem(chave(org)) === '1')
  useEffect(() => {
    if (!org) return
    supabase.from('app_settings').select('visagismo_enabled').eq('organization_id', org).maybeSingle()
      .then(({ data, error }) => { if (!error) guardar(org, !!data?.visagismo_enabled) })
  }, [org])
  return ativo
}

export async function ligarVisagismo(org: string, ativo: boolean) {
  const { data, error } = await supabase.from('app_settings').update({ visagismo_enabled: ativo }).eq('organization_id', org).select('id')
  if (error) throw error
  if (!data?.length) { // barbearia que ainda não tem a linha de ajustes
    const { error } = await supabase.from('app_settings').insert({ organization_id: org, visagismo_enabled: ativo })
    if (error) throw error
  }
  guardar(org, ativo)
}
