import { useEffect, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useAuth } from '../auth'
import { fmtDateTime, STATUS_LABEL } from '../lib/format'
import { errorMessage, supabase } from '../lib/supabase'

type Row = {
  appointment_id: string; organization_name: string; professional_name: string; service_name: string
  starts_at: string; duration_minutes: number; booking_status: string; address: string
}

export default function MyBookings() {
  const { session, ready, signOut, isManager } = useAuth()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!session) return
    supabase.rpc('get_my_booking_history_v1', { p_limit: 50, p_offset: 0 }).then(({ data, error }) => {
      if (error) { setError(errorMessage(error)); setRows([]); return }
      setRows((data ?? []) as Row[])
    })
  }, [session])

  if (ready && !session) return <Navigate to="/entrar?voltar=/conta" replace />
  const now = Date.now()
  const upcoming = (rows ?? []).filter((r) => new Date(r.starts_at).getTime() >= now && ['pending', 'approved'].includes(r.booking_status))
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
  const past = (rows ?? []).filter((r) => !upcoming.includes(r))

  return (
    <div className="stack">
      <div className="row">
        <h1>Meus horários</h1>
        <button className="btn ghost small" onClick={signOut}>Sair</button>
      </div>
      <p className="muted small">{session?.user.email}</p>
      {isManager && <Link to="/painel" className="btn">Abrir painel da barbearia</Link>}
      {error && <p className="alert">{error}</p>}
      {rows === null && <div className="card skeleton" />}

      {rows && (
        <>
          <h2>Próximos</h2>
          {upcoming.length === 0 && <p className="muted">Nenhum horário marcado. <Link to="/agendar">Agendar agora</Link></p>}
          <div className="list">{upcoming.map((r) => <Item key={r.appointment_id} r={r} />)}</div>
          {past.length > 0 && <>
            <h2>Anteriores</h2>
            <div className="list">{past.map((r) => <Item key={r.appointment_id} r={r} />)}</div>
          </>}
        </>
      )}
    </div>
  )
}

function Item({ r }: { r: Row }) {
  return (
    <div className="card">
      <div className="row">
        <strong>{r.service_name}</strong>
        <span className={'badge ' + r.booking_status}>{STATUS_LABEL[r.booking_status] ?? r.booking_status}</span>
      </div>
      <div className="muted small">{fmtDateTime(r.starts_at)} · {r.professional_name}</div>
      <div className="muted small">{r.address}</div>
    </div>
  )
}
