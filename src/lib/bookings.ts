import { useEffect } from 'react'
import { forget, refresh, useCached } from './cache'
import { supabase } from './supabase'

export type Booking = {
  appointment_id: string; organization_name: string; professional_name: string; service_name: string
  starts_at: string; duration_minutes: number; booking_status: string; address: string
}

const key = (uid: string) => 'reservas|' + uid
async function fetchBookings(): Promise<Booking[]> {
  const { data, error } = await supabase.rpc('get_my_booking_history_v1', { p_limit: 50, p_offset: 0 })
  if (error) throw error
  return (data ?? []) as Booking[]
}

/** Deixa Meus horários pronto em segundo plano. */
export const preloadBookings = (uid: string) => refresh(key(uid), fetchBookings, 60_000)
/** Algo mudou nas reservas: busca de novo, sem tirar a lista da tela. */
export const refreshBookings = (uid: string) => refresh(key(uid), fetchBookings)
/** Reserva nova: a lista guardada não vale mais. */
export const reloadBookings = (uid: string) => { forget(key(uid)); return refresh(key(uid), fetchBookings) }
export const forgetBookings = (uid: string) => forget(key(uid))

/** Reservas da conta. Confere no servidor toda vez que a tela abre e quando a pessoa volta para o app. */
export function useMyBookings(uid: string | undefined) {
  const state = useCached(uid ? key(uid) : null, fetchBookings)
  useEffect(() => {
    if (!uid) return
    const back = () => { if (document.visibilityState === 'visible') refresh(key(uid), fetchBookings) }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [uid])
  return state
}
