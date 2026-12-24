import { useEffect, useRef } from 'react'
import { supabase } from './supabase'

/** Chama atualizar quando algo muda na tabela (o Supabase só entrega o que a pessoa pode ler). Ao (re)conectar, ao voltar
    para o app e a cada minuto confere de novo, para não perder nada numa queda. Sem filtro, não faz nada. */
export function useAoVivo(table: string, filter: string | null, atualizar: () => void) {
  const atual = useRef(atualizar)
  useEffect(() => { atual.current = atualizar })
  useEffect(() => {
    if (!filter) return
    let espera: ReturnType<typeof setTimeout> | undefined
    const chamar = () => { clearTimeout(espera); espera = setTimeout(() => { if (document.visibilityState === 'visible') atual.current() }, 150) }
    const canal = supabase.channel(`${table}-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table, filter }, chamar)
      .subscribe((s) => { if (s === 'SUBSCRIBED') chamar() })
    const t = setInterval(chamar, 60_000)
    document.addEventListener('visibilitychange', chamar)
    return () => { clearTimeout(espera); clearInterval(t); document.removeEventListener('visibilitychange', chamar); void supabase.removeChannel(canal) }
  }, [table, filter])
}
