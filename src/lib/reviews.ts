import { useCallback, useEffect, useState } from 'react'
import { sameData } from './cache'
import { supabase } from './supabase'

/** Visita concluída do cliente; rating null = ainda não avaliada. */
export type MyReview = {
  appointment_ids: string[]; organization_name: string; professional_name: string; service_name: string | null
  starts_at: string; rating: number | null; comment: string | null
}

const CHANGED = 'bls-avaliacoes'
const LATER = 'bls-avaliar-depois'

/** Visitas para avaliar e já avaliadas. Atualiza ao voltar para o app e a cada minuto com ele aberto. */
export function useMyReviews(userId: string | undefined): MyReview[] {
  const [rows, setRows] = useState<MyReview[]>([])
  const load = useCallback(async () => {
    if (!userId || document.visibilityState !== 'visible') return
    const { data, error } = await supabase.rpc('get_my_reviews_v1')
    // Sem conexão (ou banco sem a função): mantém o que já estava na tela, sem atrapalhar o resto do app.
    // Sem novidade, mantém a mesma lista: a consulta de cada minuto não redesenha o app.
    if (!error) setRows((old) => sameData(old, data ?? []) ? old : (data ?? []) as MyReview[])
  }, [userId])
  useEffect(() => {
    setRows([])
    load()
    const t = setInterval(load, 60_000)
    document.addEventListener('visibilitychange', load)
    window.addEventListener(CHANGED, load)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', load); window.removeEventListener(CHANGED, load) }
  }, [load])
  return rows
}

export async function submitReview(r: MyReview, rating: number, comment: string) {
  const { error } = await supabase.rpc('submit_review_v1', { p_appointment_id: r.appointment_ids[0], p_rating: rating, p_comment: comment.trim() || null })
  // Já respondida: não reabre a janela enquanto a lista atualiza.
  if (!error) { postpone(r); window.dispatchEvent(new Event(CHANGED)) }
  return error
}

/** "Agora não": a janela não abre de novo para essa visita, mas ela continua em Meus horários. */
export function postponed(): string[] {
  try { return JSON.parse(localStorage.getItem(LATER) ?? '[]') as string[] } catch { return [] }
}
export function postpone(r: MyReview) {
  try { localStorage.setItem(LATER, JSON.stringify([...postponed(), r.appointment_ids[0]].slice(-50))) } catch { /* sem armazenamento: só fecha */ }
}
