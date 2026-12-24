import { Link, Navigate } from 'react-router-dom'
import { useAuth } from '../auth'
import { fmtDateTime, STATUS_LABEL } from '../lib/format'
import { useMyBookings, type Booking } from '../lib/bookings'
import { errorMessage } from '../lib/supabase'
import type { MyReview } from '../lib/reviews'
import { Stars } from './Reviews'

export default function MyBookings({ reviews, onReview }: { reviews: MyReview[]; onReview: (r: MyReview) => void }) {
  const { session, ready, signOut, isManager } = useAuth()
  const { data, error: failure, loading } = useMyBookings(session?.user.id)
  const error = failure ? errorMessage(failure) : null
  const rows = data ?? (error ? [] : null)

  if (ready && !session) return <Navigate to="/entrar?voltar=/conta" replace />
  const now = Date.now()
  const upcoming = (rows ?? []).filter((r) => new Date(r.starts_at).getTime() >= now && ['pending', 'approved'].includes(r.booking_status))
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
  const past = (rows ?? []).filter((r) => !upcoming.includes(r))

  const toReview = reviews.filter((r) => r.rating === null)

  return (
    <div className="stack">
      <div className="row">
        <h1>Meus horários</h1>
        <button className="btn ghost small" onClick={signOut}>Sair</button>
      </div>
      <div className="row">
        <p className="muted small">{session?.user.email}</p>
        {rows && loading && <span className="muted small" role="status">Atualizando…</span>}
      </div>
      {isManager && <Link to="/painel" className="btn">Abrir painel da barbearia</Link>}
      {error && <p className="alert">{error}</p>}
      {rows === null && <div className="card skeleton" />}

      {toReview.length > 0 && <>
        <h2>Avalie seu atendimento</h2>
        <div className="list">{toReview.map((r) => (
          <div key={r.appointment_ids[0]} className="card row to-review">
            <div><strong>{r.service_name ?? 'Atendimento'}</strong><div className="muted small">{fmtDateTime(r.starts_at)} · {r.professional_name}</div></div>
            <button className="btn small primary" onClick={() => onReview(r)}>Avaliar</button>
          </div>
        ))}</div>
      </>}

      {rows && (
        <>
          <h2>Próximos</h2>
          {upcoming.length === 0 && <p className="muted">Nenhum horário marcado. <Link to="/agendar">Agendar agora</Link></p>}
          <div className="list">{upcoming.map((r) => <Item key={r.appointment_id} r={r} />)}</div>
          {past.length > 0 && <>
            <h2>Anteriores</h2>
            <div className="list">{past.map((r) => <Item key={r.appointment_id} r={r} onReview={onReview}
              review={reviews.find((x) => x.rating !== null && x.appointment_ids[0] === r.appointment_id)} />)}</div>
          </>}
        </>
      )}
    </div>
  )
}

function Item({ r, review, onReview }: { r: Booking; review?: MyReview; onReview?: (r: MyReview) => void }) {
  return (
    <div className="card">
      <div className="row">
        <strong>{r.service_name}</strong>
        <span className={'badge ' + r.booking_status}>{STATUS_LABEL[r.booking_status] ?? r.booking_status}</span>
      </div>
      <div className="muted small">{fmtDateTime(r.starts_at)} · {r.professional_name}</div>
      <div className="muted small">{r.address}</div>
      {review?.rating && <div className="row review-line"><Stars n={review.rating} /><button className="link small" onClick={() => onReview?.(review)}>Alterar avaliação</button></div>}
    </div>
  )
}
