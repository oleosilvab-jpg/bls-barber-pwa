import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAoVivo } from './aoVivo'
import { refreshBookings, useMyBookings } from './bookings'
import { fmtDateTime } from './format'
import { supabase } from './supabase'

type Aviso = { appointment_id: string; status: 'approved' | 'rejected' | 'cancelled' }
const TITULO = { approved: 'Seu horário foi confirmado!', rejected: 'Seu pedido de horário não foi aceito', cancelled: 'Seu horário foi cancelado' }

/** Resposta da barbearia ao pedido do cliente. Aparece na hora com o app aberto, ou quando ele abrir, até a pessoa fechar. */
export default function AvisosCliente({ uid }: { uid: string }) {
  const [avisos, setAvisos] = useState<Aviso[]>([])
  const { data: reservas } = useMyBookings(avisos.length ? uid : undefined) // sem aviso, nada a buscar

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.from('client_booking_notices').select('appointment_id, status').is('read_at', null).order('created_at', { ascending: false }).limit(3)
    if (error) return // sem conexão: mantém o que já estava na tela
    setAvisos(data as Aviso[])
  }, [uid])
  useEffect(() => { void carregar() }, [carregar])
  // Aviso novo (ou que mudou): Meus horários mostra a mesma situação dele.
  const chave = avisos.map((a) => a.appointment_id + a.status).join()
  useEffect(() => { if (chave) void refreshBookings(uid) }, [chave, uid])
  useAoVivo('client_booking_notices', `user_id=eq.${uid}`, carregar)

  async function lido(id: string) {
    setAvisos((l) => l.filter((a) => a.appointment_id !== id))
    await supabase.from('client_booking_notices').update({ read_at: new Date().toISOString() }).eq('appointment_id', id)
  }

  if (!avisos.length) return null
  return (
    <div className="avisos-cliente" role="status">
      {avisos.map((a) => {
        const r = reservas?.find((x) => x.appointment_id === a.appointment_id)
        return (
          <div key={a.appointment_id} className={'card aviso-cliente ' + a.status}>
            <div className="row"><strong>{TITULO[a.status]}</strong><button type="button" className="chip" aria-label="Fechar aviso" onClick={() => lido(a.appointment_id)}>✕</button></div>
            {r && <div className="small">{r.service_name} · {fmtDateTime(r.starts_at)}<br />{[r.professional_name, r.organization_name].filter(Boolean).join(' · ')}</div>}
            {a.status === 'approved'
              ? <Link className="small" to="/conta" onClick={() => lido(a.appointment_id)}>Ver meus horários</Link>
              : <Link className="small" to="/agendar" onClick={() => lido(a.appointment_id)}>Escolher outro horário</Link>}
          </div>
        )
      })}
    </div>
  )
}
